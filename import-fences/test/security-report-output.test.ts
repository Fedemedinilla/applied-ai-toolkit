import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check } from '../src/check.ts';
import { parseConfig } from '../src/config.ts';
import { memorySource } from '../src/files.ts';
import { formatText } from '../src/report.ts';

/** A specifier and a file name are written by whoever opens the pull request, and the action prints them to the job log. */
describe('the text report', () => {
  const config = parseConfig({ groups: { web: { include: ['web/*'] } }, rules: [{ rule: 'forbidden-import', group: 'web', paths: ['server/**'], why: 'first line\nsecond line' }] });
  const report = (files: Record<string, string>) => formatText(check(config, memorySource(files)));

  it('prints a line break in a specifier as text, so it cannot start a line of its own', () => {
    const text = report({ 'web/a.ts': "import './x\\n::stop-commands::t\\nimport-fences: 0 violations in 1 files, 1 rules';" });
    expect(text.split('\n').filter((line) => /^(::|import-fences:)/.test(line))).toEqual(['import-fences: 1 violation in 1 files, 1 rules']);
    expect(text).toContain('imports ./x\\u000a::stop-commands::t\\u000aimport-fences: 0 violations in 1 files, 1 rules, which names no file');
  });

  it('prints no control or direction character of a specifier or a file name', () => {
    const text = report({ 'web/a.ts': "import './x\\u001b[2K\\u001b[1A\\u009b8m\\u202e\\u2028';", 'web/b\u001b[8m\u2066.ts': "import './y.ts';" });
    expect(text).toContain('./x\\u001b[2K\\u001b[1A\\u009b8m\\u202e\\u2028,');
    expect(text).toContain('web/b\\u001b[8m\\u2066.ts:1:1');
    expect(text).not.toMatch(/[\p{Bidi_Control}\u2028\u2029]|(?!\n)\p{Cc}/u);
  });

  it("keeps the config's own text as the project wrote it", () => {
    expect(report({ 'web/a.ts': "import './ñandú.ts';" })).toBe(
      'web/a.ts:1:1  unresolved-import  imports ./ñandú.ts, which names no file in the repository. Why: first line\nsecond line\nimport-fences: 1 violation in 1 files, 1 rules\n',
    );
  });
});

describe('the run step of action.yml', () => {
  const FOLDER = join(import.meta.dirname, '..');
  const root = mkdtempSync(join(tmpdir(), 'import-fences-link-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** Runs the step with sarif-file set to a link that the pull request committed, and returns its exit code. */
  function runWithLink(name: string, target: string): { code: number | null; output: string } {
    const step = (readFileSync(join(FOLDER, 'action.yml'), 'utf8').split('      run: |\n')[1] ?? '').split('\n').map((l) => l.slice(8)).join('\n');
    const workspace = join(root, name);
    const output = join(root, `${name}-output`);
    mkdirSync(join(workspace, 'web'), { recursive: true });
    writeFileSync(join(root, 'step.sh'), step);
    writeFileSync(output, '');
    writeFileSync(join(workspace, 'web', 'a.ts'), '');
    writeFileSync(join(workspace, 'f.json'), JSON.stringify({ groups: { web: { include: ['web/**'] } }, rules: [{ rule: 'dynamic-import', group: 'web' }] }));
    symlinkSync(target, join(workspace, 'fences.sarif'));
    const { status } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', join(root, 'step.sh')], {
      cwd: workspace,
      env: { PATH: process.env.PATH ?? '', GITHUB_ACTION_PATH: FOLDER, GITHUB_WORKSPACE: workspace, GITHUB_OUTPUT: output, RUNNER_TEMP: root, INPUT_CONFIG: 'f.json', INPUT_SARIF_FILE: 'fences.sarif', INPUT_FAIL: 'true' },
    });
    return { code: status, output: readFileSync(output, 'utf8') };
  }

  it('does not write the SARIF log through a symbolic link', () => {
    const victim = join(root, 'victim.txt');
    writeFileSync(victim, 'untouched');
    const run = runWithLink('existing', victim);
    expect(readFileSync(victim, 'utf8')).toBe('untouched');
    expect(run).toEqual({ code: 2, output: 'exit-code=2\n' });
  });

  it('does not create a file through a link that points at nothing yet', () => {
    const missing = join(root, 'created.txt');
    const run = runWithLink('dangling', missing);
    expect(() => lstatSync(missing)).toThrow(/ENOENT/);
    expect(run).toEqual({ code: 2, output: 'exit-code=2\n' });
  });
});
