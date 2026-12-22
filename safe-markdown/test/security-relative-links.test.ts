// linkTag() is exported for a caller with a URL of its own, such as a field a model filled in. A
// browser deletes tabs and line breaks before it reads a URL, so "/<tab>/host" is "//host", another
// site. In renderMarkdown a link URL ends at white space, so only linkTag can be given one.

import { describe, expect, it } from 'vitest';
import { linkTag } from '../src/index.ts';

const opts = { internalHosts: ['shop.example'], externalHosts: [] } as const;

/** The host a browser on the shop's page would visit for the tag's href. */
function hostOf(tag: string): string {
  const href = /href="([^"]*)"/.exec(tag)?.[1] ?? '';
  return new URL(href.replaceAll('&amp;', '&'), 'https://shop.example/page').host;
}

describe('linkTag and the characters a browser deletes from a URL', () => {
  it.each([
    '/\t/evil.example/login',
    '/\n/evil.example/login',
    '/\r/evil.example/login',
    '/\t\\evil.example/login',
    '/\t\n\t/evil.example/login',
    '\t//evil.example/login',
  ])('%j never becomes a link to a host outside the allowlist', (url) => {
    const tag = linkTag(url, 'your order', opts);
    expect(tag === null ? 'shop.example' : hostOf(tag)).toBe('shop.example');
  });

  it('a relative link and an allowed absolute URL that ends in a line break are still links', () => {
    expect(linkTag('/orders', 'x', opts)).toBe('<a href="/orders">x</a>');
    expect(linkTag('https://shop.example/a\n', 'x', opts)).toBe('<a href="https://shop.example/a">x</a>');
  });
});
