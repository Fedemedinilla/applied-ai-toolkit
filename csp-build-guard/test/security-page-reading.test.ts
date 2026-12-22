import { describe, expect, it } from 'vitest';
import { parsePage } from '../src/html.ts';
import { cpuMs, guard, messages } from './temp-build.ts';

// The guard answers for what the browser runs, so it has to cut a page into tags where the browser
// does. On 2026-12-22, headless Chrome 159 opened a page with each construct below: a script before the
// policy ran, or no policy applied. WHATWG HTML, 13.2.5 "Tokenization" and 13.2.6 "Tree construction".
const META = `<meta http-equiv="Content-Security-Policy" content="script-src 'self'">`;
const EARLY = '<script src="https://cdn.example/early.js"></script>';
const CONFIG = { csp: { from: 'meta' }, policy: { 'script-src': ["'self'"] } };
const page = (head: string, body = '<p>x</p>') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

describe('content that runs before the <meta> policy is seen, however the markup around it is written', () => {
  it.each([
    ['with nothing before it (control)', EARLY + META],
    ['after a comment that <!--> closes at once', `<!-->${EARLY}<!-- -->${META}`],
    ['after a comment that <!---> closes at once', `<!--->${EARLY}<!-- -->${META}`],
    ['after a comment closed by --!>', `<!-- a --!>${EARLY}<!-- b -->${META}`],
    ['after an end tag with an attribute', `<title>t</title x>${EARLY}<title></title>${META}`],
    ['after an end tag with a slash', `<title>t</title/>${EARLY}<title></title>${META}`],
    ['after a quote inside an unquoted value', `<link title=x' >${EARLY}<link title=y' >${META}`],
    ['after a comment opened in <noscript>, whose content is text', `<noscript><!-- </noscript>${EARLY}<noscript> --></noscript>${META}`],
    ['with a named entity in its type', EARLY.replace('<script', '<script type="text&sol;javascript"') + META],
    ['with a numeric entity that has no semicolon in its type', EARLY.replace('<script', '<script type="text&#47javascript"') + META],
    ['after a script text where --> shows </script> again', `<script type="text/plain">a="<!--<script>-->"</script>${EARLY}${META}`],
    ['after a script text whose <!--> closes at once', `<script type="text/plain"><!--><script></script>${EARLY}${META}`],
    ['as a stylesheet with a named entity in its rel', `<link rel="&NewLine;stylesheet" href="/s.css">${META}`],
  ])('%s', (_name, head) => {
    const report = guard({ 'index.html': page(head) }, CONFIG);
    expect(messages(report, 'policy')).toContain('index.html: the <meta> policy comes after a script or style, which runs before the policy applies');
    expect(report.ok).toBe(false);
  });
});

describe('a <meta> policy that the browser never applies does not count as delivered', () => {
  it.each([
    ['inside a <!x bogus comment', `<!x ${META}`],
    ['inside a <?x bogus comment', `<?x ${META}`],
    ['inside a </ bogus comment', `</ ${META}`],
    ['after </br>, which opens the body', `</br>${META}`],
    ['after </body>, which opens the body', `</body>${META}`],
    ['after </html>, which opens the body', `</html>${META}`],
    ['after </head> and a <noscript>, which opens the body', `</head><noscript></noscript>${META}`],
    ['after a tag spelled with a Kelvin sign, which is not a <link>', `<lin\u212A>${META}`],
    ['in a <title> that "</title" and a no-break space do not close', `<title>t</title\u00a0>${META}</title>`],
    ['in a script, where <!--<script> hides the first end tag', `<script type="text/plain"><!--<script></script>${META}--></script>`],
    ['in a <template> whose end tag is text inside <noscript>', `<template><noscript></template></noscript>${META}</template>`],
  ])('%s', (_name, head) => {
    const report = guard({ 'index.html': page(head, '<script src="/a.js"></script>'), 'a.js': 'run()' }, CONFIG);
    expect(messages(report, 'policy')).toContain('index.html: no Content-Security-Policy');
    expect(report.ok).toBe(false);
  });

  it('inside the doctype', () => {
    const report = guard({ 'index.html': `<!DOCTYPE html ${META}<html><head></head><body></body></html>` }, CONFIG);
    expect(messages(report, 'policy')).toContain('index.html: no Content-Security-Policy');
  });
});

describe('the time to read a page', () => {
  // A regex read a tag that never closes again from every "<": 1.6 s of CPU or more for each of these on 2026-12-22.
  it.each([
    ['48 kB of <a', '<a '.repeat(16_000)],
    ['64 kB of <script', '<script '.repeat(8_000)],
    ['128 kB of </a', '</a '.repeat(32_000)],
    ['one 32 kB tag name with hyphens', `<a${'-a'.repeat(16_000)}`],
  ])('stays linear over %s', (_name, html) => {
    expect(cpuMs(() => parsePage(html))).toBeLessThan(500);
  }, 60_000);
});
