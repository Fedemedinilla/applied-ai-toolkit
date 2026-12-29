// A parser that hits a syntax error guesses the rest of the file, and an import can be lost in the guess. The run reports the
// file instead of passing over it, and says nothing about a file the parser read whole, whatever a type check says of it.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import type { FencesConfigInput, RuleConfig } from '../src/config.ts';
import { syntaxError } from '../src/extract.ts';
import { places, run } from './helpers.ts';

const groups = { src: { include: ['src/**'] } };
type Rule = FencesConfigInput['rules'][number];
const noBuiltins: Rule = { rule: 'forbidden-import', group: 'src', specifiers: ['node:*'] };

describe('a file TypeScript cannot parse', () => {
  it('fails the run when the error hides a forbidden import', () => {
    // The unclosed template swallows the import, so no other rule sees it.
    const violations = run({ 'src/a.ts': "const a = 1;\nconst b = `x;\nimport 'node:fs';\n" }, { groups, rules: [noBuiltins] });
    expect(places(violations)).toEqual(['src/a.ts:4 unparsed-file']);
    expect(violations[0]?.reason).toBe('TypeScript cannot parse this file (Unterminated template literal), so an import in it may go unseen');
  });

  it('points at the first error, by line and column, and reports the file once', () => {
    const files = { 'src/a.ts': 'const ok = 1;\nconst a = ;\nconst b = ;\n' };
    const rules: Rule[] = [noBuiltins, { rule: 'relative-extension', group: 'src' }, { rule: 'dynamic-import', group: 'src' }];
    const violations = run(files, { groups, rules });
    expect(violations).toEqual([expect.objectContaining({ file: 'src/a.ts', line: 2, column: 11, rule: 'unparsed-file' })]);
  });

  it('still reports the imports the parser did read', () => {
    const violations = run({ 'src/a.ts': "import 'node:fs';\nconst a = ;\n" }, { groups, rules: [noBuiltins] });
    expect(places(violations)).toEqual(['src/a.ts:1 forbidden-import', 'src/a.ts:2 unparsed-file']);
  });

  it.each<RuleConfig['rule']>(['forbidden-import', 'single-importer', 'single-reader', 'single-string', 'relative-extension', 'dynamic-import'])(
    'is reported when only a %s rule reads it',
    (rule) => {
      const rules: Record<RuleConfig['rule'], Rule> = {
        'forbidden-import': noBuiltins,
        'single-importer': { rule: 'single-importer', group: 'src', package: 'sdk', allow: [] },
        'single-reader': { rule: 'single-reader', group: 'src', variable: 'KEY', allow: [] },
        'single-string': { rule: 'single-string', group: 'src', text: 'api.example.com', allow: [] },
        'relative-extension': { rule: 'relative-extension', group: 'src' },
        'dynamic-import': { rule: 'dynamic-import', group: 'src' },
      };
      expect(places(run({ 'src/a.ts': 'const a = ;\n' }, { groups, rules: [rules[rule]] }))).toEqual(['src/a.ts:1 unparsed-file']);
    },
  );

  it('is reported when the walk reaches it from outside the group', () => {
    const files = { 'src/a.ts': "import '../lib/b.ts';\n", 'lib/b.ts': '<<<<<<< HEAD\n=======\n>>>>>>> x\n' };
    expect(places(run(files, { groups, rules: [noBuiltins] }))).toEqual(['lib/b.ts:1 unparsed-file']);
  });

  it('is not reported when no rule reads it', () => {
    const files = { 'src/a.ts': 'export {};\n', 'notes/draft.ts': 'const a = ;\n' };
    expect(run(files, { groups, rules: [noBuiltins] })).toEqual([]);
  });

  it('is reported for the two forms Node runs and TypeScript does not read', () => {
    const files = { 'src/a.mjs': "import source x from './x.wasm';\n", 'src/b.cjs': "<!-- old browsers\nrequire('node:fs');\n" };
    expect(places(run(files, { groups, rules: [noBuiltins] }))).toEqual(expect.arrayContaining(['src/a.mjs:1 unparsed-file', 'src/b.cjs:1 unparsed-file']));
  });
});

describe('a file that is not JavaScript or TypeScript', () => {
  // The walk reaches these too, and a bundler knows what to do with them.
  it.each([
    ['./s.css', 'a { color: red }\n'],
    ['./d.json', '{ "a": 1 }\n'],
    ['./l.svg?url', '<svg><path d="M0 0"/></svg>\n'],
    ['./v.vue', '<template><p>x</p></template>\n'],
  ])('passes when the walk reaches %s', (specifier, content) => {
    const files = { 'src/a.ts': `import '${specifier}';\n`, [`src/${specifier.slice(2).split('?')[0]}`]: content };
    expect(run(files, { groups, rules: [noBuiltins] })).toEqual([]);
  });

  it('passes when new URL() names it', () => {
    const files = { 'src/a.ts': "new URL('./r.md', import.meta.url);\n", 'src/r.md': '# A title, with `code`\n' };
    expect(run(files, { groups, rules: [noBuiltins] })).toEqual([]);
  });
});

describe('a TypeScript without the list of syntax errors', () => {
  it('stops the run instead of passing every file', () => {
    expect(() => syntaxError({} as ts.SourceFile)).toThrow(/does not say whether it could parse a file/);
  });
});

describe('a file TypeScript parses', () => {
  // Errors that a type check reports and the parser does not: the whole file was read.
  it.each([
    ['a type error', 'src/a.ts', "const a: number = 'x';\n"],
    ['a type annotation in JavaScript', 'src/a.js', 'const a: number = 1;\n'],
    ['JSX in a .js file', 'src/a.js', 'export const a = <p>x</p>;\n'],
    ['a JSDoc comment with a broken type', 'src/a.js', '/** @type {foo( } */\nlet a;\n'],
    ['a shebang line and a top-level return', 'src/a.cjs', '#!/usr/bin/env node\nreturn;\n'],
    ['an empty file', 'src/a.ts', ''],
  ])('passes with %s', (_name, path, content) => {
    expect(run({ [path]: content }, { groups, rules: [noBuiltins] })).toEqual([]);
  });
});

describe('the CLI over a file TypeScript cannot parse', () => {
  const root = mkdtempSync(join(tmpdir(), 'import-fences-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'import-fences.config.json'), JSON.stringify({ groups: { all: { include: ['*.ts'] } }, rules: [{ rule: 'dynamic-import', group: 'all' }] }));
  writeFileSync(join(root, 'a.ts'), 'const a = ;\n');
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dirname, '..', 'cli.ts'), ...args], { cwd: root, encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } });

  it('prints the file and exits 1', () => {
    const { status, stdout } = cli();
    expect(stdout).toBe(
      'a.ts:1:11  unparsed-file  TypeScript cannot parse this file (Expression expected), so an import in it may go unseen\nimport-fences: 1 violation in 1 files, 1 rules\n',
    );
    expect(status).toBe(1);
  });

  it('writes it to the SARIF log with its own rule', () => {
    const { status, stdout } = cli('--sarif');
    const [sarif] = (JSON.parse(stdout) as { runs: Array<{ results: Array<{ ruleId: string; ruleIndex: number }>; tool: { driver: { rules: Array<{ id: string }> } } }> }).runs;
    expect(status).toBe(1);
    expect(sarif?.results.map((r) => [r.ruleId, sarif.tool.driver.rules[r.ruleIndex]?.id])).toEqual([['unparsed-file', 'unparsed-file']]);
  });
});
