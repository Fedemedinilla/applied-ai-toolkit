// The promise: a fence never goes green over code it did not read or could not judge. Every form the README names is
// reported, a run that cannot check exits 2, and only what the README lets through (types leaving a file) stays quiet.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check, diskSource, parseConfig } from '../src/index.ts';
import { places, run } from './helpers.ts';

const CLI = join(import.meta.dirname, '..', 'cli.ts');
const groups = { src: { include: ['src/**'] } };

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Writes the files into a fresh temporary folder and returns its path. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'import-fences-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

describe('the files a run reads', () => {
  it('reads all eight source extensions, and no other file', () => {
    const extensions = ['cjs', 'cts', 'js', 'jsx', 'mjs', 'mts', 'ts', 'tsx'];
    const root = tree({
      ...Object.fromEntries(extensions.map((e) => [`src/f.${e}`, "require('node:fs');"])),
      'src/notes.md': "require('node:fs');",
    });
    const config = parseConfig({ groups, rules: [{ rule: 'forbidden-import', group: 'src', specifiers: ['node:*'] }] });
    const result = check(config, diskSource(root));
    expect(places(result.violations)).toEqual(extensions.map((e) => `src/f.${e}:1 forbidden-import`));
    expect(result.files).toBe(8);
  });

  it('reports an import that leaves the root, even when a file is there', () => {
    const outer = tree({ 'repo/src/a.ts': "import '../../outside.ts';", 'outside.ts': '' });
    const violations = (rule: 'forbidden-import' | 'relative-extension') => {
      const config = parseConfig({ groups, rules: [rule === 'forbidden-import' ? { rule, group: 'src', paths: ['server/**'] } : { rule, group: 'src' }] });
      return places(check(config, diskSource(join(outer, 'repo'))).violations);
    };
    expect(violations('forbidden-import')).toEqual(['src/a.ts:1 unresolved-import']);
    expect(violations('relative-extension')).toEqual(['src/a.ts:1 relative-extension']);
  });
});

describe('a run that cannot read the tree', () => {
  it('exits 2 with nothing on stdout when the root of the config does not exist', () => {
    const config = { root: 'no-such-folder', groups: { src: { include: ['**/*'] } }, rules: [{ rule: 'relative-extension', group: 'src' }] };
    const cwd = tree({ 'import-fences.config.json': JSON.stringify(config) });
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI], { cwd, encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } });
    expect({ status, stdout }).toEqual({ status: 2, stdout: '' });
    expect(stderr).toContain('no-such-folder');
  });
});

describe('forbidden-import with typeOnly: allow', () => {
  it('still reports and follows import { type A }, which runs the module', () => {
    const files = {
      'src/a.ts': "import { type Message } from 'sdk';",
      'src/b.ts': "import { type Shape } from '../server/shape.ts';",
      'src/c.ts': "import { type Row } from '../lib/rows.ts';",
      'lib/rows.ts': "import '../server/shape.ts';\nexport interface Row { n: number }",
      'server/shape.ts': 'export interface Shape { n: number }',
    };
    const rules = [{ rule: 'forbidden-import' as const, group: 'src', specifiers: ['sdk'], paths: ['server/**'], typeOnly: 'allow' as const }];
    expect(places(run(files, { groups, rules }))).toEqual(['lib/rows.ts:1 forbidden-import', 'src/a.ts:1 forbidden-import', 'src/b.ts:1 forbidden-import']);
  });
});

describe('single-importer', () => {
  const rules = [{ rule: 'single-importer' as const, group: 'src', package: 'sdk', allow: ['src/client.ts'] }];

  it.each([
    ['the default import of node:module', 'src/a.ts', "import mod from 'node:module';\nconst load = mod.createRequire(import.meta.url);\nload('sdk');"],
    ["import mod = require('module')", 'src/a.cts', "import mod = require('module');\nconst load = mod.createRequire(__filename);\nload('sdk');"],
  ])('sees a require made by createRequire through %s', (_name, path, code) => {
    const files = { 'src/client.ts': "import Sdk from 'sdk';", [path]: code };
    expect(places(run(files, { groups, rules }))).toEqual([`${path}:3 single-importer`]);
  });

  it('reports a value of the package that leaves through element access or a spread in an array', () => {
    const files = {
      'src/client.ts': ["import * as sdk from 'sdk';", "export const Client = sdk['Client'];", 'export const tools = [...sdk.tools];'].join('\n'),
    };
    expect(places(run(files, { groups, rules }))).toEqual(['src/client.ts:2 no-reexport', 'src/client.ts:3 no-reexport']);
  });

  it('lets types leave through a local export, whichever side says type', () => {
    const files = {
      'src/client.ts': [
        "import type { Model } from 'sdk';",
        "import { type Message } from 'sdk';",
        "import Sdk from 'sdk';",
        'export { Model, Message };',
        'export type { Sdk as Client };',
        'export { type Sdk as Kind };',
      ].join('\n'),
    };
    expect(places(run(files, { groups, rules }))).toEqual([]);
  });
});

describe('single-string', () => {
  it('reads a template without ${}, and the middle and the end of one with them', () => {
    const files = {
      'src/a.ts': ['const a = `https://api.vendor.test/v1`;', 'const b = `https://${region}.${zone}api.vendor.test${path}`;', 'const c = `https://${region}api.vendor.test`;'].join('\n'),
    };
    const rules = [{ rule: 'single-string' as const, group: 'src', text: 'api.vendor.test', allow: [] }];
    expect(places(run(files, { groups, rules }))).toEqual(['src/a.ts:1 single-string', 'src/a.ts:2 single-string', 'src/a.ts:3 single-string']);
  });
});

describe('stale allow entries of single-reader and single-string', () => {
  it('reports an allowed file that no longer does it, and an entry that matches no file', () => {
    const files = { 'src/entry.ts': '// VENDOR_API_KEY is passed in now', 'src/client.ts': 'export const BASE = base;' };
    const v = run(files, {
      groups,
      rules: [
        { rule: 'single-reader', group: 'src', variable: 'VENDOR_API_KEY', allow: ['src/entry.ts', 'src/gone.ts'] },
        { rule: 'single-string', group: 'src', text: 'api.vendor.test', allow: ['src/client.ts', 'src/old.ts'] },
      ],
    });
    expect(v.map((x) => `${x.rule}: ${x.reason}`).sort()).toEqual([
      'stale-allow: allow entry src/client.ts matches no file that contains "api.vendor.test"; remove it',
      'stale-allow: allow entry src/entry.ts matches no file that reads VENDOR_API_KEY; remove it',
      'stale-allow: allow entry src/gone.ts matches no file of group "src"',
      'stale-allow: allow entry src/old.ts matches no file of group "src"',
    ]);
  });
});
