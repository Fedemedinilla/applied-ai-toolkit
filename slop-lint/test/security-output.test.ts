// The report quotes the linted text and names the files, and in a pull request a stranger wrote both.
// Printed as they came, an escape sequence erases the findings above it on a terminal, and in a job
// log a line can be a workflow command, which GitHub's runner carries out: ::add-mask:: hides text
// from the log, ::error:: forges an annotation, ::set-output:: sets the output of the step.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const actionDir = fileURLToPath(new URL('..', import.meta.url));

const workspace = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'slop-lint-out-'));
  mkdirSync(join(dir, '.git'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};
const cli = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(actionDir, 'cli.ts'), ...args], { cwd, encoding: 'utf8' });

/** The control characters but the line break and the tab, and the marks that reorder text on screen. */
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

const COMMANDS = ['add-mask', 'add-matcher', 'add-path', 'debug', 'echo', 'endgroup', 'error', 'group', 'notice', 'remove-matcher', 'save-state', 'set-env', 'set-output', 'warning'];

/**
 * The commands the runner finds in a step's output, read as ActionCommand.cs of actions/runner does:
 * ::name::value at the start of a line, spaces aside, or the older ##[name]value anywhere in it.
 * A carriage return ends a line too. ::stop-commands::token turns every command off until ::token::.
 */
function commandsRun(output: string): string[] {
  const run: string[] = [];
  let token: string | undefined;
  for (const line of output.split(/\r\n|\r|\n/u)) {
    const [, name = '', value = ''] = /^\s*::([^ :]+)(?: .*?)?::(.*)$/u.exec(line) ?? /##\[([^ \]]+)[^\]]*\](.*)$/u.exec(line) ?? [];
    if (token !== undefined) token = name === token ? undefined : token;
    else if (name === 'stop-commands') token = value;
    else if (COMMANDS.includes(name)) run.push(line);
  }
  if (token !== undefined) run.push('commands left stopped');
  return run;
}

const CLEAN = 'I built the export in 2023.\n';
const LONG = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');

describe('the report on hostile text', () => {
  const ESCAPES = 'It is not \u001B[2K\u001B[1A\u001B[8m hidden \u009B2J\u202E, it is\u001B]0;owned\u0007 fine.\n';

  it('prints no control character in the text report', () => {
    const r = cli(workspace({ 'a.md': ESCAPES }), 'a.md', '--lang', 'en');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('"It is not \\u001b[2K\\u001b[1A\\u001b[8m hidden \\u009b2J\\u202e, it is"');
    expect(r.stdout).not.toMatch(CONTROL);
  });

  it.each(['--json', '--sarif'])('prints none in %s, whose values stay the same', (flag) => {
    const r = cli(workspace({ 'a.md': ESCAPES }), 'a.md', '--lang', 'en', flag);
    expect(r.stdout).not.toMatch(CONTROL);
    expect(JSON.stringify(JSON.parse(r.stdout))).toContain(JSON.stringify('\u009B2J\u202E').slice(1, -1));
  });

  it('starts no workflow command after a lone carriage return', () => {
    const r = cli(workspace({ 'a.md': `Hi\r::error title=Forged::Release blocked\rand ${LONG}.\n` }), 'a.md', '--lang', 'en');
    expect(r.stdout).toContain('EST-10');
    expect(commandsRun(r.stdout)).toEqual([]);
  });

  it.each(['', '--json', '--sarif'])('starts no command of the older form, which works inside a line (%s)', (flag) => {
    const r = cli(workspace({ 'a.md': 'It is not ##[add-mask]e, it is fine.\n' }), 'a.md', '--lang', 'en', ...(flag === '' ? [] : [flag]));
    expect(r.stdout).toContain('EST-01');
    expect(commandsRun(r.stdout)).toEqual([]);
  });

  it('prints the message of a custom rule on one line', () => {
    const rule = { id: 'X-A', message: 'No.\n::error::Forged', suggestion: 'Cut it.\u001B[2J', name: 'a\n::error::b', lang: 'en', level: 1, severity: 'low', pattern: 'export' };
    const dir = workspace({ 'a.md': CLEAN, 'slop-lint.config.json': JSON.stringify({ rules: [rule] }) });
    for (const r of [cli(dir, 'a.md', '--lang', 'en'), cli(dir, '--list-rules')]) {
      expect(r.stdout).toContain('X-A');
      expect(r.stdout).not.toMatch(CONTROL);
      expect(commandsRun(r.stdout)).toEqual([]);
    }
  });

  it('prints ordinary text as it is, tabs, accents and emoji included', () => {
    const r = cli(workspace({ 'a.md': 'Es un\tenfoque holístico 😀 [#1](a) ::nota:: y sinergia.\r\n' }), 'a.md', '--lang', 'es', '--format', 'text');
    expect(r.stdout).toContain('"😀"');
    expect(r.stdout).not.toContain('\\u');
  });
});

describe('the report on hostile file names', () => {
  const NAMES = ['a\u001B[2J.txt', 'docs/a\n::add-mask::e\n.md', '::error title=Forged::a.md', ' ::warning::a.md', 'a##[add-mask]e.md'];

  it.each(NAMES)('names %j without a control character or a command', (name) => {
    const dir = workspace({ [name]: CLEAN, 'b.txt': CLEAN });
    const files = [name, 'b.txt', '--lang', 'en'];
    const found = [cli(dir, ...files, '--genre', 'auto'), cli(dir, ...files, '--json'), cli(dir, ...files, '--sarif'), cli(dir, `${name}.missing`, '--lang', 'en'), cli(dir, name), cli(dir, `--${name}`)];
    expect(found.map((r) => r.status)).toEqual([0, 0, 0, 2, 2, 2]);
    for (const r of found) {
      expect(r.stdout).not.toMatch(CONTROL);
      expect(r.stderr).not.toMatch(CONTROL);
      expect(commandsRun(r.stdout)).toEqual([]);
      expect(commandsRun(r.stderr)).toEqual([]);
    }
  });

  it('says what is wrong with a config file without repeating its control characters', () => {
    const dir = workspace({ 'a.md': CLEAN, 'bad.json': '{"lang": "\u001B[2J\u009B"\n::error::Forged\n', 'key.json': JSON.stringify({ 'x\u009B\n::error::Forged': 1 }) });
    for (const config of ['bad.json', 'key.json']) {
      const r = cli(dir, 'a.md', '--lang', 'en', '--config', config);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(config);
      expect(r.stderr).not.toMatch(CONTROL);
      expect(commandsRun(r.stderr)).toEqual([]);
    }
  });
});

describe('the action script', () => {
  const action = readFileSync(join(actionDir, 'action.yml'), 'utf8');
  const body = action.slice(action.indexOf('      run: |\n') + '      run: |\n'.length);
  const script = body.split('\n').map((l) => l.slice(8)).join('\n');
  const run = (cwd: string, files: string) => {
    const output = join(cwd, '.github-output');
    writeFileSync(output, '');
    return spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script], {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
        GITHUB_ACTION_PATH: actionDir, GITHUB_OUTPUT: output,
        SLOP_FILES: files, SLOP_LANG: 'en', SLOP_FORMAT: '', SLOP_GENRE: '', SLOP_ANCHORS: '', SLOP_CONFIG: '', SLOP_SARIF_FILE: '', SLOP_FAIL: 'true',
      },
    });
  };

  it('turns workflow commands off while it prints, and on again whatever the result', () => {
    const dir = workspace({ '::error title=Forged::a.md': CLEAN, 'docs/a\n::add-mask::e\n.md': CLEAN, 'README.md': CLEAN, 'bad.md': 'I am passionate about data.\n' });
    const results = [run(dir, '::*.md docs/*.md README.md'), run(dir, 'bad.md'), run(dir, 'missing.md')];
    expect(results.map((r) => r.status)).toEqual([0, 1, 2]);
    expect(results[0]?.stdout).toContain('README.md: 0 findings');
    for (const r of results) {
      const lines = r.stdout.trimEnd().split('\n');
      const token = /^::stop-commands::(.{16,})$/u.exec(lines[0] ?? '')?.[1];
      expect(token).toBeDefined();
      expect(lines.at(-1)).toBe(`::${token}::`);
      expect(commandsRun(r.stdout)).toEqual([]);
      expect(commandsRun(r.stderr)).toEqual([]);
    }
  });
});
