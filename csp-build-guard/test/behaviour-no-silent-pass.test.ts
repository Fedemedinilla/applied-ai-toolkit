// The promise: the guard does not turn green over something it did not check. Each test gives it a build that the
// browser would block or that a check cannot judge, and expects a failure, a SKIP or a refused config, never a PASS.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, runGuard, type CheckId, type GuardReport } from '../src/index.ts';

const CLI = join(import.meta.dirname, '..', 'cli.ts');

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Writes the files into a fresh temporary folder and returns its path. */
function build(files: Record<string, string | Buffer>): string {
  const dir = mkdtempSync(join(tmpdir(), 'csp-guard-'));
  roots.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}
/** Runs the guard over a small build, with the config next to the pages. */
function guard(files: Record<string, string | Buffer>, config: unknown, env: Record<string, string> = {}): GuardReport {
  const dir = build(files);
  return runGuard({ dir, config: parseConfig(config, dir), env });
}
const status = (report: GuardReport, id: CheckId) => report.checks.find((c) => c.id === id)?.status;
const messages = (report: GuardReport, id: CheckId) => report.checks.find((c) => c.id === id)?.failures.map((f) => f.message) ?? [];

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const literal = (value: string) => ({ csp: { from: 'literal', value } });
const vercelJson = (...rules: Array<{ source: string; headers: Record<string, string>; missing?: unknown }>) =>
  JSON.stringify({ headers: rules.map((r) => ({ ...r, headers: Object.entries(r.headers).map(([key, value]) => ({ key, value })) })) });

describe('inline content', () => {
  it('needs unsafe-hashes next to the hash of an event handler or a style attribute', () => {
    const files = { 'index.html': '<body onload="a()"><img src="x.png" onerror="b()"><p style="color:red">x</p></body>' };
    const policy = (keyword: string) => literal(`script-src ${keyword} ${sha256('a()')} ${sha256('b()')}; style-src ${keyword} ${sha256('color:red')}`);
    expect(messages(guard(files, policy("'self'")), 'inline-hashes')).toEqual([
      expect.stringMatching(/^<body onload> on index\.html is blocked by script-src: an attribute needs 'unsafe-hashes'/),
      expect.stringMatching(/^<img onerror> on index\.html is blocked by script-src: an attribute needs 'unsafe-hashes'/),
      expect.stringMatching(/^<p style> on index\.html is blocked by style-src: an attribute needs 'unsafe-hashes'/),
    ]);
    expect(messages(guard(files, policy("'unsafe-hashes'")), 'inline-hashes')).toEqual([]);
  });

  it('fails when no directive of the policy restricts it', () => {
    const report = guard({ 'index.html': '<script>a()</script><style>p{}</style><p style="color:red">x</p>' }, literal("img-src 'self'"));
    expect(messages(report, 'inline-hashes')).toEqual([
      expect.stringMatching(/inline scripts are not restricted$/),
      expect.stringMatching(/inline styles are not restricted$/),
      expect.stringMatching(/inline style attributes are not restricted$/),
    ]);
  });

  it('is not allowed by a source that only contains its hash, which the browser ignores', () => {
    for (const source of [`${sha256('a()')}${sha256('b()')}`, `x${sha256('a()')}`]) {
      const report = guard({ 'index.html': '<script>a()</script>' }, literal(`script-src ${source}`));
      expect(messages(report, 'inline-hashes'), source).toEqual([expect.stringContaining(`script-src does not list ${sha256('a()')}`)]);
    }
  });

  it('includes speculation rules, which CSP checks', () => {
    const report = guard({ 'index.html': '<script type="speculationrules">{}</script>' }, literal("script-src 'self'"));
    expect(messages(report, 'inline-hashes')).toEqual([expect.stringContaining(`script-src does not list ${sha256('{}')}`)]);
  });

  it('is held to every header policy the page receives, also with no expected policy in the config', () => {
    const rule = (source: string, value: string) => ({ source, headers: { 'Content-Security-Policy': value } });
    const files = { 'index.html': '<script>a()</script>', 'vercel.json': vercelJson(rule('/(.*)', `script-src ${sha256('a()')}`), rule('/', "script-src 'self'")) };
    const report = guard(files, { csp: { from: 'vercel-json' } });
    expect(messages(report, 'inline-hashes')).toEqual([expect.stringContaining(`script-src does not list ${sha256('a()')}`)]);
  });

  it('reports a stale hash in the second policy of a header', () => {
    const report = guard({ 'index.html': '<p></p>' }, literal(`default-src 'self', script-src ${sha256('gone()')}`));
    expect(messages(report, 'inline-hashes')).toEqual([expect.stringContaining(`script-src lists ${sha256('gone()')}, which matches no inline content`)]);
  });
});

describe('the exact policy', () => {
  it('counts a hash as one source too many unless the config says "hashes": true', () => {
    const hash = sha256('a()');
    const diffs = (expected: unknown) =>
      messages(guard({ 'index.html': '<script>a()</script>' }, { ...literal(`script-src 'self' ${hash}`), policy: { 'script-src': expected } }), 'policy');
    expect(diffs(["'self'"])).toEqual([`index.html: script-src: unexpected ${hash}`]);
    expect(diffs({ sources: ["'self'"] })).toEqual([`index.html: script-src: unexpected ${hash}`]);
    expect(diffs({ sources: ["'self'"], hashes: true })).toEqual([]);
  });

  it('fails report-uri and sandbox in a <meta>, where the browser ignores them', () => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; report-uri /r; sandbox">`;
    const report = guard({ 'index.html': meta }, { csp: { from: 'meta' }, policy: { 'default-src': ["'self'"], 'report-uri': ['/r'], sandbox: [] } });
    expect(messages(report, 'policy')).toEqual([expect.stringContaining('report-uri has no effect in a <meta>'), expect.stringContaining('sandbox has no effect in a <meta>')]);
  });

  it('fails a <meta> policy that comes after a <style>', () => {
    const page = `<style>p{}</style><meta http-equiv="Content-Security-Policy" content="default-src 'self'">`;
    const report = guard({ 'index.html': page }, { csp: { from: 'meta' }, policy: { 'default-src': ["'self'"] } });
    expect(messages(report, 'policy')).toEqual([expect.stringContaining('the <meta> policy comes after a script or style')]);
  });

  it('reports a <meta> policy the browser ignores, also when the real one is a header', () => {
    const page = `<body><meta http-equiv="Content-Security-Policy" content="default-src 'self'">`;
    const report = guard({ 'index.html': page }, { ...literal("default-src 'self'"), policy: { 'default-src': ["'self'"] } });
    expect(messages(report, 'policy')).toEqual([expect.stringMatching(/^index\.html: a <meta> policy outside <head>/)]);
  });
});

describe('the deploy rules', () => {
  const csp = { 'Content-Security-Policy': "default-src 'self'" };
  const policy = { 'default-src': ["'self'"] };

  it('fails a header with another value than the config expects', () => {
    const report = guard(
      { 'index.html': '', 'vercel.json': vercelJson({ source: '/(.*)', headers: { ...csp, 'X-Content-Type-Options': 'sniff' } }) },
      { csp: { from: 'vercel-json' }, headers: { 'X-Content-Type-Options': 'nosniff' } },
    );
    expect(status(report, 'headers')).toBe('fail');
    expect(messages(report, 'headers')).toEqual(['index.html: X-Content-Type-Options is "sniff", expected "nosniff"']);
  });

  const condition = [{ type: 'host', value: 'example.test' }];
  it.each([
    ['"missing" in vercel.json', 'vercel-json', 'vercel.json', vercelJson({ source: '/(.*)', headers: csp, missing: condition })],
    ['braces in a vercel.json source', 'vercel-json', 'vercel.json', vercelJson({ source: '/(.*)', headers: csp }, { source: '/{en}', headers: csp })],
    ['"has" in Build Output', 'vercel-output', 'config.json', JSON.stringify({ routes: [{ src: '/.*', headers: csp, has: condition }] })],
    ['"missing" in Build Output', 'vercel-output', 'config.json', JSON.stringify({ routes: [{ src: '/.*', headers: csp, missing: condition }] })],
  ])('refuses a rule it cannot evaluate: %s', (_name, from, file, content) => {
    expect(() => guard({ 'index.html': '', [file]: content }, { csp: { from } })).toThrow(ConfigError);
  });

  it('sees a second policy set for the clean URL of a page', () => {
    const rules = vercelJson({ source: '/(.*)', headers: csp }, { source: '/about', headers: { 'Content-Security-Policy': 'default-src *' } });
    const report = guard({ 'about.html': '', 'vercel.json': rules }, { csp: { from: 'vercel-json' }, policy });
    expect(messages(report, 'policy')).toEqual([expect.stringContaining('2 rules set Content-Security-Policy')]);
  });

  it('matches the rules at the URL under basePath', () => {
    const run = (source: string) => guard({ 'about.html': '', 'vercel.json': vercelJson({ source, headers: csp }) }, { basePath: '/app', csp: { from: 'vercel-json' }, policy });
    expect(messages(run('/app/(.*)'), 'policy')).toEqual([]);
    expect(messages(run('/about'), 'policy')).toEqual(['about.html: no Content-Security-Policy']);
  });
});

describe('secrets', () => {
  it('searches the variables after one that is skipped for being unset', () => {
    const files = { 'index.html': '', 'a.js': 'const k="fictional-value-1234"' };
    const report = guard(files, { secrets: { env: ['UNSET', 'SET'], missing: 'skip' } }, { SET: 'fictional-value-1234' });
    expect(messages(report, 'secrets')).toEqual(['the value of SET is in a.js']);
  });

  it('searches a value of exactly minLength characters, 8 by default, and refuses one of 7', () => {
    const run = (value: string) => messages(guard({ 'index.html': '', 'a.js': 'const a="abcd1234"' }, { secrets: { env: ['S'] } }, { S: value }), 'secrets');
    expect(run('abcd1234')).toEqual(['the value of S is in a.js']);
    expect(run('abcd123')).toEqual([expect.stringMatching(/^S is shorter than 8 characters/)]);
  });

  it('reports SKIP, not PASS, when it searched for no variable', () => {
    expect(status(guard({ 'index.html': '' }, { secrets: { env: ['UNSET'], missing: 'skip' } }), 'secrets')).toBe('skip');
  });

  it.each([
    ['a.js.br', brotliCompressSync],
    ['a.js.gz', gzipSync],
  ])('finds a value that only shows after decompressing %s', (name, compress) => {
    const value = 'fictional-value-1234';
    const packed = compress(Buffer.from(`const filler="${'lorem ipsum dolor sit amet '.repeat(200)}";const k="${value}"`));
    // Brotli stores a short text as it is, so a short sample would pass with no decompression. This one does not.
    expect(packed.includes(value)).toBe(false);
    const report = guard({ 'index.html': '', [name]: packed }, { secrets: { env: ['S'] } }, { S: value });
    expect(messages(report, 'secrets')).toEqual([`the value of S is in ${name}`]);
  });
});

describe('lookbehind', () => {
  // A release that cannot parse lookbehind and the first one the README lists as able to.
  it.each([
    ['chrome', '61', '62'],
    ['edge', '78', '79'],
    ['firefox', '77', '78'],
    ['safari', '16.3', '16.4'],
    ['ios', '16.3', '16.4'],
    ['opera', '48', '49'],
    ['samsung', '7.4', '8.2'],
  ])('fails for %s %s and skips for %s', (browser, before, at) => {
    const run = (version: string) => status(guard({ 'index.html': '', 'a.js': 'const r=/(?<=a)b/' }, { lookbehind: { targets: { [browser]: version } } }), 'lookbehind');
    expect(run(before)).toBe('fail');
    expect(run(at)).toBe('skip');
  });

  it('scans .mjs files by default, and an inline nomodule script, which old browsers run', () => {
    const report = guard({ 'index.html': '<script nomodule>const r=/(?<=a)b/</script>', 'b.mjs': 'const r=/(?<!a)b/' }, {});
    expect(messages(report, 'lookbehind')).toEqual([expect.stringMatching(/^b\.mjs:1:10: /), expect.stringMatching(/^index\.html, inline script 1: /)]);
  });
});

describe('js-budget', () => {
  // Digests do not compress, so a file of them weighs its length plus a few bytes, the same on every run.
  const noise = (length: number) => Buffer.concat(Array.from({ length: Math.ceil(length / 32) }, (_, i) => createHash('sha256').update(String(i)).digest())).subarray(0, length);

  it.each(['gzipKb', 'brotliKb'])('holds %s by itself, in kB of 1000 bytes', (limit) => {
    // Compressed, the file is over 2000 bytes and under 2048.
    const files = { 'index.html': '<script src="/a.js"></script>', 'a.js': noise(2010) };
    const run = (kb: number) => status(guard(files, { lookbehind: false, budgets: [{ pages: 'index.html', [limit]: kb }] }), 'js-budget');
    expect(run(2)).toBe('fail');
    expect(run(2.1)).toBe('pass');
  });

  it('counts a modulepreload link', () => {
    const files = { 'index.html': '<link rel="modulepreload" href="/a.js">', 'a.js': noise(3000) };
    const report = guard(files, { lookbehind: false, budgets: [{ pages: 'index.html', gzipKb: 1 }] });
    expect(messages(report, 'js-budget')).toEqual([expect.stringMatching(/^index\.html: .* gzip, budget 1 kB \(largest: \/a\.js /)]);
  });

  it('fails a script URL outside basePath instead of measuring another file for it', () => {
    const files = { 'index.html': '<script src="/old/a.js"></script>', 'a.js': 'a()' };
    const report = guard(files, { basePath: '/app', lookbehind: false, budgets: [{ pages: 'index.html', gzipKb: 1 }] });
    expect(messages(report, 'js-budget')).toEqual(['cannot measure /old/a.js (not in the build), loaded by index.html']);
  });
});

describe('a run that cannot check what it was asked to', () => {
  it.each([
    ['a misspelled top-level key', { polcy: { 'default-src': ["'self'"] } }],
    ['a secrets list with no name', { secrets: { env: [] } }],
  ])('refuses a config with %s', (_name, config) => {
    expect(() => parseConfig(config, '.')).toThrow(ConfigError);
  });

  it('reads the pages of the root when config.json has no numeric version', () => {
    const report = guard({ 'config.json': '{"name":"site"}', 'static/a.html': '', 'index.html': '' }, {});
    expect(report.pages).toBe(2);
  });

  it('exits 2 with nothing on stdout after an error it does not expect: the csp file is a folder', () => {
    const cwd = build({ 'index.html': '', 'csp-guard.config.json': JSON.stringify({ csp: { from: 'vercel-json', file: '.' } }) });
    const { status: code, stdout, stderr } = spawnSync(process.execPath, [CLI, '--dir', '.'], { cwd, encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } });
    expect({ code, stdout }).toEqual({ code: 2, stdout: '' });
    expect(stderr).not.toBe('');
  });
});
