// Which Vercel routes send their headers with a page. Vercel is the reference: `@vercel/routing-utils` 6.6.6 compiles a
// `source`, and the dev server of the CLI 48.0.0 runs the phases of a Build Output (both read on 2026-12-29).
import { describe, expect, it } from 'vitest';
import { guard, messages } from './temp-build.ts';

const POLICY = "script-src 'self'";
const OTHER = "script-src 'none'";
const CSP = 'Content-Security-Policy';
const policy = { 'script-src': ["'self'"] };
const NONE = 'no Content-Security-Policy';

describe('the last slash of a vercel.json source', () => {
  const check = (sources: readonly string[], trailingSlash?: unknown, page = 'blog/index.html') =>
    messages(
      guard(
        { [page]: '<p>x</p>', 'vercel.json': JSON.stringify({ trailingSlash, headers: sources.map((source) => ({ source, headers: [{ key: CSP, value: POLICY }] })) }) },
        { csp: { from: 'vercel-json' }, policy },
      ),
      'policy',
    );

  it.each([
    ['/blog', '/blog/ is served without it'],
    ['/blog/', '/blog is served without it'],
    ['/blog/(.*)', '/blog is served without it'],
    ['/blog/:path*', '/blog/ is served without it'],
  ])('fails %s with trailingSlash unset, since %s', (source) => {
    expect(check([source])).toEqual([`blog/index.html: ${NONE}`]);
  });

  it.each([[['/(.*)']], [['/blog(/?)']], [['/blog', '/blog/']], [['/blog', '/blog/(.*)']]])('passes %j with trailingSlash unset, since both forms get it', (sources) => {
    expect(check(sources)).toEqual([]);
  });

  it('asks only for /blog/ with trailingSlash: true', () => {
    expect(check(['/blog/(.*)'], true)).toEqual([]);
    expect(check(['/blog/'], true)).toEqual([]);
    expect(check(['/blog'], true)).toEqual([`blog/index.html: ${NONE}`]);
  });

  it('asks only for /blog with trailingSlash: false', () => {
    expect(check(['/blog'], false)).toEqual([]);
    expect(check(['/blog/:path*'], false)).toEqual([]);
    expect(check(['/blog/'], false)).toEqual([`blog/index.html: ${NONE}`]);
  });

  it.each([undefined, true, false])('asks for / on the home page with trailingSlash: %s', (trailingSlash) => {
    expect(check(['/'], trailingSlash, 'index.html')).toEqual([]);
    expect(check(['/blog'], trailingSlash, 'index.html')).toEqual([`index.html: ${NONE}`]);
  });

  it('reads a page that is not an index at the clean URL trailingSlash leaves', () => {
    expect(check(['/about'], undefined, 'about.html')).toEqual([]);
    expect(check(['/about'], false, 'about.html')).toEqual([]);
    expect(check(['/about'], true, 'about.html')).toEqual([`about.html: ${NONE}`]);
    expect(check(['/about/'], true, 'about.html')).toEqual([]);
    expect(check(['/about.html'], true, 'about.html')).toEqual([]);
  });

  it('still fails two rules that meet on one URL, and two forms with different policies', () => {
    expect(check(['/blog', '/blog/', '/(.*)'])).toEqual([expect.stringContaining('3 rules set Content-Security-Policy')]);
    const vercel = { headers: [{ source: '/blog', headers: [{ key: CSP, value: POLICY }] }, { source: '/blog/', headers: [{ key: CSP, value: OTHER }] }] };
    const report = guard({ 'blog/index.html': '<p>x</p>', 'vercel.json': JSON.stringify(vercel) }, { csp: { from: 'vercel-json' }, policy });
    expect(messages(report, 'policy')).toEqual([expect.stringContaining('2 rules set Content-Security-Policy')]);
  });

  it('applies to the other headers too', () => {
    const vercel = { headers: [{ source: '/blog', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] }] };
    const config = { csp: { from: 'vercel-json' }, headers: { 'X-Content-Type-Options': 'nosniff' } };
    expect(messages(guard({ 'blog/index.html': '<p>x</p>', 'vercel.json': JSON.stringify(vercel) }, config), 'headers')).toEqual([
      'blog/index.html: missing X-Content-Type-Options: nosniff',
    ]);
  });

  it('stops on a trailingSlash that is not a boolean', () => {
    expect(() => check(['/(.*)'], 'always')).toThrow(/"trailingSlash" must be true or false/);
  });

  it('leaves Netlify as it was: either form of the folder is enough', () => {
    const report = guard({ 'blog/index.html': '<p>x</p>', _headers: `/blog\n  ${CSP}: ${POLICY}\n` }, { csp: { from: 'netlify-headers' }, policy });
    expect(messages(report, 'policy')).toEqual([]);
  });
});

describe('the routes of a Build Output', () => {
  const send = { [CSP]: POLICY };
  const check = (routes: readonly unknown[]) =>
    messages(guard({ 'config.json': JSON.stringify({ version: 3, routes }), 'static/index.html': '<p>x</p>' }, { csp: { from: 'vercel-output' }, policy }), 'policy');
  const missing = [`static/index.html: ${NONE}`];

  it.each(['filesystem', 'miss', 'rewrite', 'resource', 'error'])('does not count a route after handle: %s, which a static file never reaches', (handle) => {
    expect(check([{ handle }, { src: '/.*', headers: send, continue: true }])).toEqual(missing);
  });

  it('counts a route before the first handle, and one after handle: hit', () => {
    expect(check([{ src: '/.*', headers: send, continue: true }, { handle: 'filesystem' }])).toEqual([]);
    expect(check([{ handle: 'filesystem' }, { handle: 'hit' }, { src: '/.*', headers: send, continue: true }])).toEqual([]);
  });

  it('does not count a route for another method', () => {
    expect(check([{ src: '/.*', methods: ['POST'], headers: send, continue: true }])).toEqual(missing);
    expect(check([{ src: '/.*', methods: ['HEAD', 'OPTIONS'], headers: send, continue: true }])).toEqual(missing);
    expect(check([{ src: '/.*', methods: ['GET', 'HEAD'], headers: send, continue: true }])).toEqual([]);
  });

  it('does not count a route after a match with no continue', () => {
    expect(check([{ src: '/.*', headers: { 'X-A': '1' } }, { src: '/.*', headers: send, continue: true }])).toEqual(missing);
    expect(check([{ src: '/', dest: '/index.html' }, { src: '/.*', headers: send, continue: true }])).toEqual(missing);
    expect(check([{ src: '/.*', headers: { 'X-A': '1' }, continue: true }, { src: '/.*', headers: send }])).toEqual([]);
    expect(check([{ src: '/other', headers: { 'X-A': '1' } }, { src: '/.*', headers: send }])).toEqual([]);
    // The second policy is never sent, so it is no conflict.
    expect(check([{ src: '/.*', headers: send }, { src: '/.*', headers: { [CSP]: OTHER }, continue: true }])).toEqual([]);
  });

  it('reads the hit phase after a match with no continue, which ends its own phase only', () => {
    expect(check([{ src: '/.*', headers: { 'X-A': '1' } }, { handle: 'hit' }, { src: '/.*', headers: send, continue: true }])).toEqual([]);
    const both = check([{ src: '/.*', headers: send }, { handle: 'hit' }, { src: '/.*', headers: { [CSP]: OTHER }, continue: true }]);
    expect(both).toEqual([expect.stringContaining('2 rules set Content-Security-Policy')]);
  });

  it('is content with one form of a folder, since a route may redirect the other', () => {
    const routes = [{ src: '^/blog/$', status: 308, headers: { Location: '/blog' } }, { src: '^/blog$', headers: send, continue: true }];
    const report = guard({ 'config.json': JSON.stringify({ version: 3, routes }), 'static/blog/index.html': '<p>x</p>' }, { csp: { from: 'vercel-output' }, policy });
    expect(messages(report, 'policy')).toEqual([]);
  });

  it('refuses a condition only where it could decide the headers of a page', () => {
    const has = [{ type: 'host', value: 'x.example' }];
    expect(() => check([{ src: '/.*', has, headers: send, continue: true }])).toThrow(/has/);
    expect(check([{ src: '/.*', has, dest: '/x' }, { src: '/.*', headers: send, continue: true }])).toEqual([]);
    expect(check([{ src: '/.*', headers: send, continue: true }, { handle: 'miss' }, { src: '/.*', has, headers: { 'X-A': '1' }, continue: true }])).toEqual([]);
  });
});

describe('an ordinary build with the two files of a Build Output', () => {
  const added = { 'config.json': '{"version": 3}', 'static/index.html': '<p>x</p>' };
  const inline = '<script>go()</script>';
  const config = { csp: { from: 'literal', value: POLICY } };

  it('has its pages checked, not only those of static/', () => {
    const report = guard({ ...added, 'index.html': inline, 'blog/index.html': inline }, config);
    expect(report.pages).toBe(3);
    expect(messages(report, 'inline-hashes').join('\n')).toContain('index.html');
    expect(report.ok).toBe(false);
  });

  it('is not a Build Output because a deeper folder is called static', () => {
    expect(guard({ ...added, 'blog/static/x.html': inline }, config).pages).toBe(2);
  });

  it('is still a Build Output when the only other pages are fallbacks in functions/', () => {
    const report = guard({ ...added, 'functions/blog.prerender-fallback.html': inline }, config);
    expect(report.pages).toBe(1);
    expect(report.staticRoot.endsWith('/static')).toBe(true);
    expect(report.ok).toBe(true);
  });
});
