// The CLI and the action's script on the promises of the README: exit 2 on bad usage, a config
// that reaches only its own folder, fingerprints that survive a suppression, and a pattern list
// where each pattern has to match a file. Offline, in temporary folders, on fictional text.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const actionDir = fileURLToPath(new URL('..', import.meta.url));

const workspace = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'slop-lint-behaviour-'));
  // A .git marker, so config discovery never looks above the workspace.
  mkdirSync(join(dir, '.git'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};
const cli = (cwd: string, args: string[], input?: string) =>
  spawnSync(process.execPath, [join(actionDir, 'cli.ts'), ...args], { cwd, encoding: 'utf8', ...(input === undefined ? {} : { input }) });

const BANNED = 'I have a proven track record in data.\n';
const CLEAN = 'I built the export in Python in 2023.\n';

describe('usage', () => {
  it('exits 2 on an option it does not know, and lints nothing', () => {
    const dir = workspace({ 'a.txt': CLEAN });
    for (const option of ['--no-confg', '--sarfi']) {
      const r = cli(dir, ['a.txt', '--lang', 'en', option]);
      expect(r.status, option).toBe(2);
      expect(r.stdout, option).toBe('');
      expect(r.stderr).toContain(`unknown option ${option}\n`);
    }
  });
});

describe('a file outside the config folder', () => {
  it('is not ignored by the globs of that folder', () => {
    const dir = workspace({ 'project/slop-lint.config.json': JSON.stringify({ lang: 'en', ignore: ['**/*.txt'] }), 'project/in.txt': BANNED, 'out.txt': BANNED });
    const project = join(dir, 'project');
    expect(cli(project, ['in.txt']).status).toBe(0);
    const r = cli(project, ['../out.txt']);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('LEX-03');
  });

  it('gets the top-level settings, as standard input does, and never an override, even of **', () => {
    const config = JSON.stringify({ lang: 'en', overrides: [{ files: ['**'], ruleSettings: { 'LEX-03': 'off' } }] });
    const dir = workspace({ 'project/slop-lint.config.json': config, 'project/in.txt': BANNED, 'out.txt': BANNED });
    const project = join(dir, 'project');
    expect(cli(project, ['in.txt']).status).toBe(0);
    for (const r of [cli(project, ['../out.txt']), cli(project, ['-'], BANNED)]) {
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('LEX-03');
    }
  });
});

describe('SARIF', () => {
  interface Log {
    runs: Array<{ results: Array<{ partialFingerprints: Record<string, string>; suppressions?: unknown[] }> }>;
  }
  const results = (source: string) => (JSON.parse(cli(workspace({ 'a.md': source }), ['a.md', '--lang', 'en', '--sarif']).stdout) as Log).runs[0]?.results ?? [];

  it('keeps every fingerprint when the first of two equal matches is suppressed', () => {
    const plain = results('I am passionate about data.\n\nI am passionate about people.\n');
    const first = results('<!-- slop-lint-disable-next-line LEX-03 -->\nI am passionate about data.\n\nI am passionate about people.\n');
    expect(plain.map((r) => r.suppressions)).toEqual([undefined, undefined]);
    expect(new Set(plain.map((r) => r.partialFingerprints['slopLint/v1'])).size).toBe(2);
    // The suppressed one is the first in the file, so match the results by their fingerprint.
    const byPrint = new Map(first.map((r) => [r.partialFingerprints['slopLint/v1'], r.suppressions !== undefined]));
    expect(plain.map((r) => byPrint.get(r.partialFingerprints['slopLint/v1']))).toEqual([true, false]);
  });
});

describe('the action script', () => {
  const action = readFileSync(join(actionDir, 'action.yml'), 'utf8');
  const script = action
    .slice(action.indexOf('      run: |\n') + '      run: |\n'.length)
    .split('\n')
    .map((l) => l.slice(8))
    .join('\n');
  const run = (cwd: string, files: string) => {
    const output = join(cwd, '.github-output');
    writeFileSync(output, '');
    return spawnSync('bash', ['--noprofile', '--norc', '-c', script], {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
        GITHUB_ACTION_PATH: actionDir, GITHUB_OUTPUT: output,
        SLOP_FILES: files, SLOP_LANG: 'en', SLOP_FORMAT: '', SLOP_GENRE: '', SLOP_ANCHORS: '', SLOP_CONFIG: '', SLOP_SARIF_FILE: '', SLOP_FAIL: 'false',
      },
    });
  };

  it('fails when one pattern of several matches no file, so a typo leaves nothing unlinted in silence', () => {
    const r = run(workspace({ 'README.md': CLEAN, 'docs/a.md': CLEAN }), 'README.md doc/*.md');
    expect(r.status).toBe(2);
    expect(r.stderr).toBe('slop-lint: no file matches doc/*.md\n');
  });
});
