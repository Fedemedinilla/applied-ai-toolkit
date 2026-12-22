import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { staticImports } from '../src/checks/js-budget.ts';
import { parseConfig } from '../src/config.ts';
import { runGuard } from '../src/run.ts';
import { InputError } from '../src/site.ts';
import { cpuMs, guard, messages } from './temp-build.ts';

// CSP3 matches keyword sources without regard to case. On 2026-12-22, headless Chrome 159 ran an
// inline script under script-src 'self' 'UNSAFE-INLINE'.
describe("'unsafe-inline' written in another case", () => {
  it.each(["'UNSAFE-INLINE'", "'Unsafe-Inline'"])('fails the inline check for %s, as the lowercase one does', (source) => {
    const report = guard({ 'index.html': '<p>x</p>' }, { csp: { from: 'literal', value: `script-src 'self' ${source}` } });
    expect(messages(report, 'inline-hashes')).toEqual([expect.stringContaining('which lets any injected inline script run')]);
    expect(report.ok).toBe(false);
  });
});

// A visitor asks for "/" and "/blog/", and the host matches its header rules against the path that
// was asked for, so a rule for "/index.html" sends nothing with "/".
describe('a header rule that only covers the file name of an index page', () => {
  const POLICY = "script-src 'self'";
  const pages = { 'index.html': '<p>x</p>', 'blog/index.html': '<p>x</p>' };
  const policy = { 'script-src': ["'self'"] };
  const vercel = (source: string) =>
    JSON.stringify({ headers: [{ source, headers: [{ key: 'Content-Security-Policy', value: POLICY }, { key: 'X-Content-Type-Options', value: 'nosniff' }] }] });

  it('leaves / and /blog/ without the policy and the other headers in vercel.json', () => {
    const report = guard({ ...pages, 'vercel.json': vercel('/(.*).html') }, { csp: { from: 'vercel-json' }, policy, headers: { 'X-Content-Type-Options': 'nosniff' } });
    expect(messages(report, 'policy')).toEqual(['blog/index.html and 1 more page: no Content-Security-Policy']);
    expect(messages(report, 'headers')).toEqual(['blog/index.html and 1 more page: missing X-Content-Type-Options: nosniff']);
  });

  it('leaves them without the policy in a Netlify _headers file', () => {
    const headers = `/index.html\n  Content-Security-Policy: ${POLICY}\n/blog/index.html\n  Content-Security-Policy: ${POLICY}\n`;
    const report = guard({ ...pages, _headers: headers }, { csp: { from: 'netlify-headers' }, policy });
    expect(messages(report, 'policy')).toEqual(['blog/index.html and 1 more page: no Content-Security-Policy']);
  });

  it('passes a rule that covers the folder, and a page that is not an index by either of its URLs', () => {
    expect(guard({ ...pages, 'vercel.json': vercel('/(.*)') }, { csp: { from: 'vercel-json' }, policy }).ok).toBe(true);
    expect(guard({ 'about.html': '<p>x</p>', 'vercel.json': vercel('/(.*).html') }, { csp: { from: 'vercel-json' }, policy }).ok).toBe(true);
  });
});

// README, check 3: the check "searches every file under --dir". Linux takes any bytes as a name.
describe.runIf(process.platform === 'linux')('a file whose name is not UTF-8', () => {
  const SECRET = 'fixture-secret-value-0001';
  const build = (before: string, after: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'csp-guard-'));
    writeFileSync(join(dir, 'index.html'), '<p></p>');
    writeFileSync(join(dir, 'csp-guard.config.json'), JSON.stringify({ secrets: { env: ['S'] } }));
    // 0xF1 is "ñ" in Latin-1, as an old zip file unpacks "año.js".
    writeFileSync(Buffer.concat([Buffer.from(`${dir}/${before}`), Buffer.from([0xf1]), Buffer.from(after)]), `const k="${SECRET}"`);
    return dir;
  };

  it('stops the run instead of being left out of the search', () => {
    const dir = build('a', 'o.js');
    expect(() => runGuard({ dir, config: parseConfig({ secrets: { env: ['S'] } }, dir), env: { S: SECRET } })).toThrow(InputError);
  });

  it('is named on one line of stderr, with exit code 2', () => {
    const dir = build('a\n::add-mask::FAIL\n', '.js');
    const cli = join(import.meta.dirname, '..', 'cli.ts');
    const run = spawnSync(process.execPath, [cli, '--dir', dir, '--config', join(dir, 'csp-guard.config.json')], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', S: SECRET } });
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr.trimEnd().split('\n')).toEqual([expect.stringContaining('holds a name that is not UTF-8')]);
  });
});

describe('the time to find static imports', () => {
  // A comment is blanked to spaces first, so a license comment after `export` is a long run of them.
  // Each of these took 3 s of CPU or more on 2026-12-22, when several parts of the regex could match a space.
  it.each([
    ['2 kB of comment after export', `export/*${'x'.repeat(2_000)}*/const a=1;`],
    ['2 kB of spaces after import', `;import${' '.repeat(2_000)};`],
    ['88 kB of export lists with no from', 'export {a}\n'.repeat(8_000)],
  ])('stays linear over %s', (_name, code) => {
    expect(cpuMs(() => staticImports(code))).toBeLessThan(500);
  }, 60_000);
});
