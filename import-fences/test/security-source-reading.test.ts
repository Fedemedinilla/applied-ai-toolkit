import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check, matchesSpecifier } from '../src/check.ts';
import { NODE_BUILTINS, parseConfig } from '../src/config.ts';
import { diskSource } from '../src/files.ts';
import { globMatcher } from '../src/glob.ts';
import { places, run } from './helpers.ts';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'import-fences-read-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const web = { include: ['web/**'] };
const crossing = "import { db } from '../server/db.ts';\n";

/** tsc decodes a source by its byte order mark and compiles UTF-16 in either order. */
describe('a source saved as UTF-16', () => {
  it('is checked like the same file in UTF-8, at the same line and column', () => {
    const code = `${crossing}  import sdk from 'sdk';\n`;
    const le = Buffer.from(`\uFEFF${code}`, 'utf16le');
    const root = tree({ 'server/db.ts': '', 'web/utf8.ts': code, 'web/le.ts': le, 'web/be.ts': Buffer.from(le).swap16() });
    const config = parseConfig({
      groups: { web },
      rules: [
        { rule: 'forbidden-import', group: 'web', paths: ['server/**'], external: ['sdk'] },
        { rule: 'single-importer', group: 'web', package: 'sdk', allow: [] },
      ],
    });
    const found = check(config, diskSource(root)).violations.map((v) => `${v.file}:${v.line}:${v.column} ${v.rule}`);
    expect(found).toEqual(['be', 'le', 'utf8'].flatMap((n) => [`web/${n}.ts:1:1 forbidden-import`, `web/${n}.ts:2:3 single-importer`]));
  });

  it('does not stop the run when its last character is cut', () => {
    const cut = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(crossing, 'utf16le').swap16(), Buffer.from([0x00])]);
    const root = tree({ 'server/db.ts': '', 'web/a.ts': cut });
    const config = parseConfig({ groups: { web }, rules: [{ rule: 'forbidden-import', group: 'web', paths: ['server/**'] }] });
    expect(places(check(config, diskSource(root)).violations)).toEqual(['web/a.ts:1 unparsed-file', 'web/a.ts:1 forbidden-import']);
  });
});

/** `.` in a RegExp stops at \n, \r, U+2028 and U+2029, all of which a file name may hold on Linux and in git. */
describe('a file name with a line terminator', () => {
  it('matches the glob of its folder', () => {
    for (const c of ['\n', '\r', '\u2028', '\u2029']) {
      expect(globMatcher(['src/client/**'])(`src/client/a${c}b.ts`), JSON.stringify(c)).toBe(true);
      expect(globMatcher(['src**'])(`src/a${c}b.ts`), JSON.stringify(c)).toBe(true);
      expect(globMatcher(['src/client'])(`src/client${c}`), JSON.stringify(c)).toBe(false);
    }
  });

  it('stays in its group, so its imports are checked', () => {
    const v = run({ 'web/ok.ts': '', 'web/a\u2028.ts': crossing, 'server/db.ts': '' }, { groups: { web }, rules: [{ rule: 'forbidden-import', group: 'web', paths: ['server/**'] }] });
    expect(v.map((x) => x.rule)).toEqual(['forbidden-import']);
  });
});

describe('NODE_BUILTINS holds every built-in Node loads', () => {
  it('matches each name of builtinModules, the ones with an underscore too', () => {
    expect(builtinModules.filter((m) => !NODE_BUILTINS.some((p) => matchesSpecifier(m, p)))).toEqual([]);
  });

  it('forbidden-import reports _http_client, which opens sockets without node:http', () => {
    const v = run({ 'web/a.ts': "import { ClientRequest } from '_http_client';" }, { groups: { web }, rules: [{ rule: 'forbidden-import', group: 'web', specifiers: [...NODE_BUILTINS] }] });
    expect(places(v)).toEqual(['web/a.ts:1 forbidden-import']);
  });
});
