import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatReport } from '../src/report.ts';
import { toSarif } from '../src/sarif.ts';
import type { GuardReport } from '../src/types.ts';
import { guard, messages } from './temp-build.ts';

const BUDGET = { budgets: [{ pages: '**/*.html', gzipKb: 10 }] };

// README, check 3: "Reports name the variable and the file, never the value". The job log and the
// uploaded SARIF file of a public repository are public too.
describe('a leaked value stays out of every report, whichever check quotes the text around it', () => {
  const SECRET = 'fixture-secret-value-0001';
  const outputs = (report: GuardReport) => [formatReport(report, 'dist'), JSON.stringify(report), JSON.stringify(toSarif(report, { configPath: 'csp-guard.config.json' }))];

  it('in a script URL, which the budget check quotes', () => {
    const report = guard({ 'index.html': `<script src="https://maps.example/api.js?key=${SECRET}"></script>` }, { ...BUDGET, secrets: { env: ['MAPS_KEY'] } }, { MAPS_KEY: SECRET });
    expect(messages(report, 'secrets')).toEqual(['the value of MAPS_KEY is in index.html']);
    expect(messages(report, 'js-budget')).toEqual(['cannot measure https://maps.example/api.js?key=<MAPS_KEY> (another origin), loaded by index.html']);
    for (const text of outputs(report)) expect(text).not.toContain(SECRET);
  });

  it('in the policy, which the policy check quotes', () => {
    const page = `<meta http-equiv="Content-Security-Policy" content="script-src 'self'; report-to https://logs.example/${SECRET}">`;
    const report = guard({ 'index.html': page }, { csp: { from: 'meta' }, policy: { 'script-src': ["'self'"] }, secrets: { env: ['LOG_KEY'] } }, { LOG_KEY: SECRET });
    expect(messages(report, 'policy')).toEqual(['index.html: unexpected directive report-to https://logs.example/<LOG_KEY>']);
    for (const text of outputs(report)) expect(text).not.toContain(SECRET);
  });

  it('inside a base64 blob in a script URL', () => {
    const blob = Buffer.from(`{"k":"${SECRET}"}`).toString('base64url');
    const report = guard({ 'index.html': `<script src="https://cdn.example/l.js?c=${blob}"></script>` }, { ...BUDGET, secrets: { env: ['K'] } }, { K: SECRET });
    expect(messages(report, 'secrets')).toEqual([expect.stringContaining('the value of K is in index.html (base64')]);
    for (const text of outputs(report)) expect(text).not.toContain(blob);
  });

  it('in the name of a folder, which every failure about a page there carries', () => {
    const page = `preview/${SECRET}/index.html`;
    const report = guard({ 'index.html': '<p></p>', [page]: '<script src="https://cdn.example/a.js"></script><script>/(?<=a)b/</script>' }, { ...BUDGET, secrets: { env: ['TOKEN'] } }, { TOKEN: SECRET });
    expect(report.checks.flatMap((c) => c.failures.map((f) => f.file))).toEqual(['preview/<TOKEN>/index.html', 'preview/<TOKEN>/index.html']);
    for (const text of outputs(report)) expect(text).not.toContain(SECRET);
  });

  // The parser cuts a policy at semicolons, commas and spaces, and lowercases the names of directives.
  it('in the pieces that the policy parser makes of it', () => {
    const value = 'Server=db.example;Password=Zx9fictional,Pool=FixtureMain more-fixture-text';
    const page = `<meta http-equiv="Content-Security-Policy" content="script-src 'self' ${value}">`;
    const report = guard({ 'index.html': page }, { csp: { from: 'meta' }, policy: { 'script-src': ["'self'"] }, secrets: { env: ['DB'] } }, { DB: value });
    expect(messages(report, 'secrets')).toEqual(['the value of DB is in index.html']);
    expect(messages(report, 'policy').join('\n')).toContain('unexpected <DB>');
    for (const text of outputs(report)) expect(text).not.toMatch(/db\.example|zx9fictional|fixturemain|more-fixture-text/i);
  });

  it('when a second value contains the first one', () => {
    const report = guard({ 'index.html': `<script src="https://cdn.example/l.js?c=${SECRET}-long"></script>` }, { ...BUDGET, secrets: { env: ['A', 'B'] } }, { A: SECRET, B: `${SECRET}-long` });
    expect(messages(report, 'js-budget')).toEqual(['cannot measure https://cdn.example/l.js?c=<B> (another origin), loaded by index.html']);
  });
});

// GitHub Actions runs a line of a step's output that starts with "::" as a command, and "##[" as one
// anywhere in a line (actions/runner, src/Runner.Common/ActionCommand.cs). A terminal obeys escape sequences.
describe('text from the build cannot start a line of the text report', () => {
  it.each([
    [
      'a script URL',
      { 'index.html': '<script src="https://bad host/&#10;::stop-commands::x&#10;OK: 6 checks passed, 0 skipped&#27;[8m"></script>' },
      BUDGET,
    ],
    ['a page name', { 'index.html': '<p></p>', 'x\n::add-mask::FAIL\n.html': '<p onclick="a()"></p>' }, { csp: { from: 'literal', value: "script-src 'self'" } }],
    [
      'a page name in the budget summary and in the list of the heaviest pages',
      { 'index.html': '<p></p>', 'x\n::add-mask::FAIL\n.html': '<script>run()</script>' },
      { ...BUDGET, csp: { from: 'literal', value: "script-src 'self'" } },
    ],
    [
      'a header value',
      { 'index.html': '<p></p>', 'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'X-A', value: 'a\n::error::forged' }] }] }) },
      { csp: { from: 'vercel-json' }, headers: { 'X-A': 'b' } },
    ],
    ['a command that needs no line of its own', { 'index.html': '<script src="https://bad host/##[add-mask]FAIL"></script>' }, BUDGET],
  ])('%s', (_name, files, config) => {
    const report = guard(files, config);
    expect(report.ok).toBe(false);
    const text = formatReport(report, 'dist');
    const lines = text.trimEnd().split('\n');
    expect(lines.filter((l) => /^\s*::|^OK: |##\[/.test(l))).toEqual([]);
    expect(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(text)).toBe(false);
  });

  // The runner looks for "##[" inside a line, so a JSON string in the job log can carry a command too.
  it.each(['--json', '--sarif'])('nor put a command inside a line of the %s output, which still parses to the same text', (format) => {
    const dir = mkdtempSync(join(tmpdir(), 'csp-guard-'));
    writeFileSync(join(dir, 'index.html'), '<script src="https://bad host/##[add-mask]FAIL"></script>');
    writeFileSync(join(dir, 'csp-guard.config.json'), JSON.stringify(BUDGET));
    const cli = join(import.meta.dirname, '..', 'cli.ts');
    const run = spawnSync(process.execPath, [cli, '--dir', dir, '--config', join(dir, 'csp-guard.config.json'), format], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain('##[');
    expect(JSON.stringify(JSON.parse(run.stdout))).toContain('cannot measure https://bad host/##[add-mask]FAIL (not a valid URL)');
  });

  it('nor of the error for a deploy rule that the guard cannot read', () => {
    const vercel = JSON.stringify({ headers: [{ source: '/a\n::add-mask::FAIL', headers: [] }] });
    let message = '';
    try {
      guard({ 'index.html': '<p></p>', 'vercel.json': vercel }, { csp: { from: 'vercel-json' } });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('invalid parameter');
    expect(message.split('\n')).toHaveLength(1);
  });
});
