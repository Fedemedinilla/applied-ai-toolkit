// The repository's own gates, run the way CI and the npm scripts run them: the audit gate's limits
// and exit codes, what the audit scope counts as changed, and the benchmark CLI with its default
// files. Everything happens in temporary folders; npm is a fake script, so there is no network. The
// file covers three folders of test/ and lives in this one, which units.ts maps whole.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CALIBRATION_VERSION } from '../bench/calibration.ts';
import { type AuditException, type AuditReport, gate } from '../maintenance/audit-gate.ts';
import { buildScope, gitScope, importEdges, type Scope } from './scope.ts';

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tooling-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const write = (root: string, path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const script = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const ADVISORY = 'https://example.test/advisories/FIXTURE-1';
const report: AuditReport = { vulnerabilities: { 'fixture-pkg': { name: 'fixture-pkg', severity: 'low', via: [{ url: ADVISORY }] } } };
const exception = (over: Partial<AuditException> = {}): AuditException => ({
  advisory: ADVISORY,
  package: 'fixture-pkg',
  reason: 'the affected function is never called',
  evidence: 'searched the sources for it',
  expires: '2027-01-31',
  ...over,
});

describe('the limits of an audit exception', () => {
  const today = '2027-01-01';

  it('holds 90 days ahead and not 91', () => {
    expect(gate(report, [exception({ expires: '2027-04-01' })], today).ok).toBe(true);
    expect(gate(report, [exception({ expires: '2027-04-02' })], today).ok).toBe(false);
  });

  it('excuses only the package it names', () => {
    const result = gate(report, [exception({ package: 'another-pkg' })], today);
    expect(result.ok).toBe(false);
    expect(result.excepted).toEqual([]);
    expect(result.problems).toContain(`fixture-pkg: ${ADVISORY} has no exception`);
  });

  it.each(['2027-13-01', '2027-1-5'])('refuses the expiry date %s, which would otherwise never expire', (expires) => {
    expect(gate(report, [exception({ expires })], today).ok).toBe(false);
  });
});

describe('the audit gate as the Quality workflow runs it', () => {
  /** Runs audit-gate.ts on a folder whose `npm audit --json` prints `json`. */
  function run(json: unknown, exceptions?: readonly AuditException[]) {
    const root = temp();
    write(root, 'bin/npm', '#!/bin/sh\ncat report.json\nexit 1\n');
    chmodSync(join(root, 'bin/npm'), 0o755);
    write(root, 'folder/report.json', JSON.stringify(json));
    if (exceptions) write(root, 'folder/audit-exceptions.json', JSON.stringify({ exceptions }));
    return spawnSync(process.execPath, [script('../maintenance/audit-gate.ts'), join(root, 'folder')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${join(root, 'bin')}${delimiter}${process.env['PATH'] ?? ''}` },
    });
  }

  it('exits 1 on an advisory with no exception, and 0 once the folder file names it', () => {
    const failed = run(report);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain(ADVISORY);
    const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const passed = run(report, [exception({ expires: soon })]);
    expect(passed.status).toBe(0);
    expect(passed.stdout).toContain('pass (1 excepted, 0 problem(s))');
  });

  it('exits 2 when npm gives no report, and 3 without a folder', () => {
    expect(run({ error: { code: 'ENOLOCK' } }).status).toBe(2);
    expect(spawnSync(process.execPath, [script('../maintenance/audit-gate.ts')], { encoding: 'utf8' }).status).toBe(3);
  });
});

describe('what the audit scope counts as changed', () => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env, encoding: 'utf8' });

  function repo(): string {
    const root = temp();
    git(root, 'init', '-q', '-b', 'main');
    write(root, '.gitignore', '*.local\n');
    write(root, 'gateway/src/caps.ts', 'export const cap = 1;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'base');
    git(root, 'branch', 'base');
    git(root, 'switch', '-q', '-c', 'work');
    write(root, 'gateway/src/caps.ts', 'export const cap = 2;\n');
    git(root, 'commit', '-qam', 'change');
    return root;
  }

  it('is not dirty with everything committed, and leaves ignored files out', () => {
    const root = repo();
    write(root, 'gateway/notes.local', 'scratch\n');
    const scope: Scope = gitScope({ cwd: root, base: 'base' });
    expect(scope.files).toEqual(['gateway/src/caps.ts']);
    expect(scope.dirty).toBe(false);
  });

  it('refuses a flag given as the value of --base or --out, and writes nothing', () => {
    const root = repo();
    const run = spawnSync(process.execPath, [script('./cli.ts'), '--base', 'base', '--out', '--json'], { cwd: root, encoding: 'utf8', env });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('--out needs a value');
    expect(existsSync(join(root, '--json'))).toBe(false);
  });

  const files: Record<string, string> = {
    'gateway/src/index.ts': 'export const cap = 1;\n',
    'content-forge/src/forge.ts': "import { cap } from '../../gateway/src/index.ts';\nexport const forge = cap;\n",
    'content-forge/src/index.ts': "export { forge } from './forge.ts';\n",
  };
  const edges = importEdges(Object.keys(files), (path) => files[path] ?? null);
  const input = { root: '/repo', base: 'b', mergeBase: 'm', head: 'h', branch: 'w', dirty: false, edges };

  it('names only imports that cross into another unit', () => {
    const scope = buildScope({ ...input, changed: ['gateway/src/index.ts'] });
    expect(scope.dependents).toHaveLength(1);
    expect(scope.dependents[0]?.because.map((b) => b.importer)).toEqual(['content-forge/src/forge.ts']);
  });

  it('lists a unit once, as changed, when it also imports another changed unit', () => {
    const scope = buildScope({ ...input, changed: ['gateway/src/index.ts', 'content-forge/src/index.ts'] });
    expect(scope.units.map((u) => [u.id, u.reason])).toEqual([
      ['gateway', 'changed'],
      ['content-forge', 'changed'],
    ]);
    expect(scope.dependents).toEqual([]);
  });
});

describe('the benchmark CLI with its default files', () => {
  const cli = script('../bench/cli.ts');
  const bench = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  const raw = (root: string, folder: string, p50: number) => {
    write(root, `reports/bench/raw/${folder}/calibration.json`, JSON.stringify({ version: CALIBRATION_VERSION, medianMs: 4 }));
    write(root, `reports/bench/raw/${folder}/parse.json`, JSON.stringify({ latency: { p50, mean: p50, rme: 1, samplesCount: 10 } }));
  };
  const benches = (root: string) => Object.keys((JSON.parse(readFileSync(join(root, 'reports/bench/result.json'), 'utf8')) as { benches: object }).benches);

  it('clean drops the last run, so a deleted bench is not collected again', () => {
    const root = temp();
    raw(root, 'deleted-lib', 4);
    expect(bench(root, 'clean').status).toBe(0);
    expect(existsSync(join(root, 'reports/bench/raw'))).toBe(false);
    raw(root, 'lib', 4);
    expect(bench(root, 'collect').status).toBe(0);
    expect(benches(root)).toEqual(['lib/parse']);
  });

  it('compare reads test/bench/baseline.json, and exits 1 when the run is slower than it', () => {
    const root = temp();
    raw(root, 'lib', 4);
    expect(bench(root, 'collect', '--out', 'test/bench/baseline.json').status).toBe(0);
    raw(root, 'lib', 40);
    expect(bench(root, 'collect').status).toBe(0);
    const compared = bench(root, 'compare');
    expect(compared.status).toBe(1);
    expect(compared.stdout).toMatch(/lib\/parse.*regression/);
  });
});
