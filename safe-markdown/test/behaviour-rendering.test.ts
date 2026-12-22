// What surrounds a block must survive it: every line of the reply comes out, once and in order, and
// lines with pipes are a table only when a separator line says so. Then the options and the URL
// refusals of the README, at their edges.

import { describe, expect, it } from 'vitest';
import { renderInline, renderMarkdown } from '../src/index.ts';

const opts = { internalHosts: ['shop.example'] } as const;
const md = (s: string) => renderMarkdown(s, opts);
const TABLE = '<div class="md-tablewrap"><table class="md-table"><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table></div>';

describe('the order of blocks', () => {
  it('keeps the text before and after a table, in that order', () => {
    expect(md('Before\n| a |\n|---|\n| 1 |\nAfter\nLast')).toBe(`<p>Before</p>${TABLE}<p>After<br>Last</p>`);
  });

  it('closes a list before the table or the paragraph that follows it', () => {
    expect(md('- one\n| a |\n|---|\n| 1 |')).toBe(`<ul><li>one</li></ul>${TABLE}`);
    expect(md('- one\nThen this\n- two')).toBe('<ul><li>one</li></ul><p>Then this</p><ul><li>two</li></ul>');
  });

  it('a line that holds only spaces separates paragraphs', () => {
    expect(md('one\n   \ntwo')).toBe('<p>one</p><p>two</p>');
  });
});

describe('what is a table', () => {
  it.each([
    ['two rows with no separator', '| a | b |\n| c | d |', '<p>| a | b |<br>| c | d |</p>'],
    ['a row followed by prose', '| total |\nThank you', '<p>| total |<br>Thank you</p>'],
    ['a row followed by a rule with no pipe', '| a |\n---', '<p>| a |<br>---</p>'],
  ])('%s stays text, with no line lost', (_name, reply, html) => {
    expect(md(reply)).toBe(html);
  });

  it('spaces around the rows add no cell', () => {
    expect(md('  | a |  \n  |---|\n  | 1 |  ')).toBe(TABLE);
  });
});

describe('maxLength', () => {
  it('a reply of exactly the limit is whole, and one character more is cut', () => {
    expect(renderMarkdown('abc', { ...opts, maxLength: 3 })).toBe('<p>abc</p>');
    expect(renderMarkdown('a'.repeat(20_000), opts)).toBe(`<p>${'a'.repeat(20_000)}</p>`);
    expect(renderMarkdown('a'.repeat(20_001), opts)).toBe(`<p>${'a'.repeat(20_000)}…</p>`);
  });
});

describe('the host lists', () => {
  it('an entry with spaces around it, as a comma-split setting gives, still names its host', () => {
    const spaced = { internalHosts: [' shop.example '], externalHosts: [' maps.example '] };
    expect(renderInline('[a](https://shop.example/) [b](https://maps.example/)', spaced)).toBe(
      '<a href="https://shop.example/">a</a> <a href="https://maps.example/" target="_blank" rel="noopener noreferrer">b</a>',
    );
  });

  it('with no internal host, prose comes back as written', () => {
    expect(renderInline('the value is null or undefined', { internalHosts: [] })).toBe('the value is null or undefined');
  });
});

describe('refusals', () => {
  it('a class prefix that starts well and then leaves the attribute is refused', () => {
    expect(() => renderMarkdown('`x`', { ...opts, classPrefix: 'md" onclick="x' })).toThrow(/classPrefix/);
  });

  it.each(['https://:secret@evil.example/', 'https://user@evil.example/'])('a URL with only one half of the userinfo is not a link: %s', (url) => {
    expect(renderInline(`[x](${url})`, opts)).not.toContain('<a ');
  });
});
