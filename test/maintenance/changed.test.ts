// .github/scripts/changed.sh against real git repositories: a pull request merge commit as
// actions/checkout leaves it (fetch-depth: 2), and a push whose previous commit is only on the
// remote. The script decides whether the php and postgres jobs of ci.yml run their steps, and
// every case it cannot decide must run them.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../.github/scripts/changed.sh', import.meta.url));
const PATHS = ['wp-hardening/', '.github/workflows/ci.yml'];
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_NOSYSTEM: '1', HOME: tmpdir() };

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args], { cwd, env: ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'changed-'));
  dirs.push(dir);
  return dir;
}

function commit(repo: string, files: Record<string, string>, message: string): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/** A repository with one commit on main that has a file in every folder the tests touch. */
function origin(): string {
  const repo = tempDir();
  git(repo, 'init', '-q');
  commit(repo, { 'wp-hardening/plugin.php': '1', 'gateway/src/index.ts': '1', '.github/workflows/ci.yml': '1', 'wp-hardening-notes/a.md': '1' }, 'base');
  return repo;
}

/** Runs the script in `cwd` and returns what it wrote to GITHUB_OUTPUT, and its exit code. */
function run(cwd: string, env: Record<string, string>, paths = PATHS): { output: string; status: number | null } {
  const output = join(tempDir(), 'output');
  writeFileSync(output, '');
  const r = spawnSync('bash', [SCRIPT, ...paths], { cwd, env: { ...ENV, ...env, GITHUB_OUTPUT: output }, encoding: 'utf8' });
  return { output: readFileSync(output, 'utf8'), status: r.status };
}

/**
 * The checkout of a pull request: a shallow clone (depth 2) of the merge commit of a branch that
 * changed `files` into main.
 */
function pullRequest(files: Record<string, string>): string {
  return pullRequestWith((repo) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
  });
}

/** The same checkout, where the branch's one commit is whatever `change` does to the work tree. */
function pullRequestWith(change: (repo: string) => void): string {
  const repo = origin();
  git(repo, 'checkout', '-q', '-b', 'topic');
  change(repo);
  commit(repo, {}, 'topic');
  git(repo, 'checkout', '-q', 'main');
  commit(repo, { 'gateway/src/other.ts': 'main moved on' }, 'main');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'topic');
  const clone = tempDir();
  git(clone, 'clone', '-q', '--depth=2', `file://${repo}`, '.');
  return clone;
}

/** The checkout of a push to main: a depth-1 clone of HEAD, with `before` only on the remote. */
function push(files: Record<string, string>): { clone: string; before: string } {
  const repo = origin();
  const before = commit(repo, { 'gateway/src/index.ts': '2' }, 'previous push');
  commit(repo, files, 'this push');
  const clone = tempDir();
  git(clone, 'clone', '-q', '--depth=1', `file://${repo}`, '.');
  return { clone, before };
}

describe('changed.sh on a pull request', () => {
  it('runs when the pull request changes a file under a listed folder', () => {
    expect(run(pullRequest({ 'wp-hardening/plugin.php': '2' }), { EVENT: 'pull_request' })).toEqual({ output: 'run=true\n', status: 0 });
  });

  it('runs when the pull request changes a listed file', () => {
    expect(run(pullRequest({ '.github/workflows/ci.yml': '2' }), { EVENT: 'pull_request' }).output).toBe('run=true\n');
  });

  it('skips when only other folders changed, base commits included', () => {
    expect(run(pullRequest({ 'gateway/src/index.ts': '2' }), { EVENT: 'pull_request' })).toEqual({ output: 'run=false\n', status: 0 });
  });

  it('does not take a folder for another folder that starts with its name', () => {
    expect(run(pullRequest({ 'wp-hardening-notes/a.md': '2' }), { EVENT: 'pull_request' }).output).toBe('run=false\n');
  });

  it('runs when a file leaves a listed folder: a rename counts both of its paths', () => {
    const clone = pullRequestWith((repo) => git(repo, 'mv', 'wp-hardening/plugin.php', 'gateway/src/plugin.php'));
    expect(run(clone, { EVENT: 'pull_request' }).output).toBe('run=true\n');
  });

  it('runs when a file of a listed folder is deleted', () => {
    const clone = pullRequestWith((repo) => git(repo, 'rm', '-q', 'wp-hardening/plugin.php'));
    expect(run(clone, { EVENT: 'pull_request' }).output).toBe('run=true\n');
  });

  it('runs when the checkout is not a merge commit, since it cannot tell the base', () => {
    const repo = origin();
    commit(repo, { 'gateway/src/index.ts': '2' }, 'no merge');
    expect(run(repo, { EVENT: 'pull_request' }).output).toBe('run=true\n');
  });
});

// Without -z, git prints such a name in double quotes with octal escapes
// ("wp-hardening/src/a\303\261o.php"), and a name that starts with a quote is under no folder.
describe('changed.sh with a file name git would quote', () => {
  it.each(['año.php', 'a"b.php', 'a\\b.php', 'a\tb.php', 'a\nb.php', '\n.php'])('runs when the pull request adds %j to a listed folder', (name) => {
    expect(run(pullRequest({ [`wp-hardening/src/${name}`]: '<?php' }), { EVENT: 'pull_request' })).toEqual({ output: 'run=true\n', status: 0 });
  });

  it('runs when a push adds one', () => {
    const { clone, before } = push({ 'wp-hardening/src/año.php': '<?php' });
    expect(run(clone, { EVENT: 'push', BEFORE: before }).output).toBe('run=true\n');
  });

  it('still skips when the name is in another folder', () => {
    expect(run(pullRequest({ 'docs/año.md': '1', 'docs/a"b.md': '1' }), { EVENT: 'pull_request' }).output).toBe('run=false\n');
  });

  it('prints the name on one line of the job log, so it cannot start a workflow command there', () => {
    const clone = pullRequest({ 'wp-hardening/a\r::warning::forged': '1' });
    const log = spawnSync('bash', [SCRIPT, ...PATHS], { cwd: clone, env: { ...ENV, EVENT: 'pull_request', GITHUB_OUTPUT: join(tempDir(), 'output') }, encoding: 'utf8' }).stdout;
    expect(log).toContain('run=true');
    expect(log.split(/[\r\n]/).filter((line) => line.startsWith('::'))).toEqual([]);
  });
});

describe('changed.sh on a push', () => {
  it('fetches the previous commit and skips when nothing listed changed', () => {
    const { clone, before } = push({ 'gateway/src/index.ts': '3' });
    expect(() => git(clone, 'cat-file', '-e', `${before}^{commit}`)).toThrow();
    expect(run(clone, { EVENT: 'push', BEFORE: before })).toEqual({ output: 'run=false\n', status: 0 });
  });

  it('runs when a file moves out of a listed folder since the previous commit', () => {
    const repo = origin();
    const before = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'mv', 'wp-hardening/plugin.php', 'gateway/src/plugin.php');
    commit(repo, {}, 'move');
    const clone = tempDir();
    git(clone, 'clone', '-q', '--depth=1', `file://${repo}`, '.');
    expect(run(clone, { EVENT: 'push', BEFORE: before }).output).toBe('run=true\n');
  });

  it('runs when a listed folder changed since the previous commit', () => {
    const { clone, before } = push({ 'wp-hardening/plugin.php': '3' });
    expect(run(clone, { EVENT: 'push', BEFORE: before }).output).toBe('run=true\n');
  });

  it.each([
    ['the first push of a branch', '0'.repeat(40)],
    ['no previous commit', ''],
    ['a value that is not a commit id', 'HEAD; echo run=false'],
    ['a commit the remote does not have', 'f'.repeat(40)],
  ])('runs on %s', (_, before) => {
    const { clone } = push({ 'gateway/src/index.ts': '3' });
    expect(run(clone, { EVENT: 'push', BEFORE: before })).toEqual({ output: 'run=true\n', status: 0 });
  });
});

describe('changed.sh on anything else', () => {
  it('runs on another event, such as a manual run', () => {
    const { clone } = push({ 'gateway/src/index.ts': '3' });
    expect(run(clone, { EVENT: 'workflow_dispatch' }).output).toBe('run=true\n');
  });

  it('fails without paths, so a job cannot skip by mistake', () => {
    const { clone, before } = push({ 'gateway/src/index.ts': '3' });
    expect(run(clone, { EVENT: 'push', BEFORE: before }, [])).toEqual({ output: '', status: 2 });
  });
});

/** The text of one job of ci.yml, from its key to the next job's key. */
function job(name: string): string {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const block = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, 'm').exec(ci)?.[1];
  if (block === undefined) throw new Error(`ci.yml has no job ${name}`);
  return block;
}

describe('the php and postgres jobs of ci.yml', () => {
  it.each([
    ['php', 'wp-hardening (PHP)', 'wp-hardening/', 4],
    ['postgres', 'Gateway SQL (PostgreSQL)', 'gateway/sql/', 4],
  ])('%s keeps its check name and runs every step after the decision only when it says so', (name, check, folder, after) => {
    const text = job(name);
    // The name is the required check; a job-level if would let a broken decision pass it.
    expect(text).toContain(`    name: ${check}\n`);
    expect(text).not.toMatch(/^ {4}if:/m);
    const steps = text.split(/^ {6}- /m).slice(1);
    expect(steps[0]).toMatch(/^uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n[\s\S]*fetch-depth: 2\n/);
    const at = steps.findIndex((s) => s.startsWith('id: changes\n'));
    expect(at).toBe(1);
    const decision = steps[at] ?? '';
    expect(decision).toContain('EVENT: ${{ github.event_name }}\n');
    expect(decision).toContain('BEFORE: ${{ github.event.before }}\n');
    expect(decision).toContain(`run: bash .github/scripts/changed.sh ${folder} .github/workflows/ci.yml .github/scripts/changed.sh\n`);
    const rest = steps.slice(at + 1);
    expect(rest.length).toBeGreaterThanOrEqual(after);
    for (const step of rest) expect(step).toContain("\n        if: steps.changes.outputs.run == 'true'\n");
  });
});
