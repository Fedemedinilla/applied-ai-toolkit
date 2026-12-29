// After `--` every argument is a file. The shell expands a glob to the names it finds, and a file can be named like an option.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const cli = join(import.meta.dirname, '..', 'cli.ts');
const dir = mkdtempSync(join(tmpdir(), 'slop-lint-dash-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const CLEAN = 'The import runs at 6.\n';
// LEX-03, a level 1 rule, so the file fails the run when it is read.
const SLOP = 'I am writing to express my interest.\n';
const files = { '--config=notes.md': SLOP, '--help': SLOP, '-h': SLOP, '--json': SLOP, '--unknown.md': SLOP, '--': SLOP, 'plain.md': CLEAN };
for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
const run = (args: string[], input?: string) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', ...(input === undefined ? {} : { input }) });

describe('-- on the command line', () => {
  it.each(['--config=notes.md', '--help', '-h', '--json', '--unknown.md', '--'])('reads the file %s after it, and fails on what the file says', (name) => {
    const r = run(['--lang', 'en', '--', name]);
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain(`${name}:1:1 `);
    expect(r.stdout).toContain('LEX-03');
    expect(r.status).toBe(1);
  });

  it('lints every name a glob gives, with the option-like ones', () => {
    // What the shell makes of `slop-lint --lang en -- *.md` in this folder.
    const r = run(['--lang', 'en', '--', '--config=notes.md', '--unknown.md', 'plain.md']);
    expect(r.stderr).toBe('');
    expect(r.stdout).toMatch(/^--config=notes\.md: 1 findings/mu);
    expect(r.stdout).toMatch(/^--unknown\.md: 1 findings/mu);
    expect(r.stdout).toMatch(/^plain\.md: 0 findings/mu);
    expect(r.status).toBe(1);
  });

  it('keeps the options and files before it', () => {
    const r = run(['plain.md', '--lang', 'en', '--json', '--', '--unknown.md']);
    expect(r.stderr).toBe('');
    expect((JSON.parse(r.stdout) as Array<{ file: string }>).map((f) => f.file)).toEqual(['plain.md', '--unknown.md']);
  });

  it('still reads - as standard input, as other tools do', () => {
    expect(run(['--lang', 'en', '--', '-'], SLOP).stdout).toMatch(/^-:1:1 .*LEX-03/u);
  });

  it('names the file in the SARIF log and takes one for --list-rules', () => {
    expect(run(['--lang', 'en', '--sarif', '--', '--unknown.md']).stdout).toContain('"uri": "--unknown.md"');
    // The override applies only if the name after -- is the file whose rules are listed.
    writeFileSync(join(dir, 'rules.json'), JSON.stringify({ overrides: [{ files: ['--unknown.md'], ruleSettings: { 'LEX-03': 'off' } }] }));
    expect(run(['--list-rules', '--config', 'rules.json', '--', '--unknown.md']).stdout).toContain('1 off (LEX-03)');
  });

  it('is a usage error with no file after it, and none before', () => {
    const r = run(['--lang', 'en', '--']);
    expect(r.stderr).toMatch(/^missing input file\n/u);
    expect(r.status).toBe(2);
  });

  it('changes nothing before it: an unknown option is an error, and --help prints the usage', () => {
    expect(run(['--lang', 'en', '--unknown.md', '--', 'plain.md']).stderr).toMatch(/^unknown option --unknown\.md\n/u);
    expect(run(['--help', '--', 'plain.md']).stdout).toMatch(/^usage: /u);
  });
});
