// What a reply can cost the page that shows it. The model writes the reply, so whoever steers the
// model picks its shape: the HTML and the time must grow with the characters of the reply.

import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/index.ts';

const opts = { internalHosts: [] } as const;

/** A table of about `chars` characters: half in header columns, half in rows of one empty cell. */
function wideTable(chars: number): string {
  const columns = Math.floor(chars / 4);
  const rows = Math.floor(chars / 2 / 3);
  return [`${'|a'.repeat(columns)}|`, '|-|', ...Array.from({ length: rows }, () => '||')].join('\n');
}

const cells = (html: string): number => html.split('<td>').length - 1;

describe('a table whose rows are shorter than its header', () => {
  // Every size here is under the default maxLength of 20,000 characters.
  it('writes a number of cells that grows with the reply, not with columns times rows', () => {
    const small = cells(renderMarkdown(wideTable(1_000), opts));
    const large = cells(renderMarkdown(wideTable(4_000), opts));
    // Four times the reply may write four times the cells, with room to spare. Columns times rows
    // writes sixteen.
    expect(large / small).toBeLessThan(6);
  });

  it('keeps the HTML within a constant factor of the reply', () => {
    const reply = wideTable(4_000);
    expect(renderMarkdown(reply, opts).length).toBeLessThan(100 * reply.length);
  });

  it('shares one limit between the tables of a reply', () => {
    const reply = `${wideTable(4_000)}\n\n${wideTable(4_000)}`;
    expect(cells(renderMarkdown(reply, opts))).toBeLessThan(reply.length);
  });

  it('keeps the text of a later row, however many cells the rows before it were missing', () => {
    const html = renderMarkdown(`${wideTable(4_000)}\n| first | second |`, opts);
    expect(html).toContain('<tr><td>first</td><td>second</td>');
  });

  it('still fills an ordinary short row, and still drops cells past the header', () => {
    expect(renderMarkdown('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |', opts)).toContain(
      '<tbody><tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr></tbody>',
    );
  });
});

describe('a code block that ends in a run of blank lines and one more character', () => {
  // CPU time of this process, so that other work on the machine does not count. A regex that looks
  // for the last line breaks starts again at each of them, and this input took it 13 s on 2026-12-22.
  it('120,000 line breaks take well under a second', () => {
    const reply = `\`\`\`\n${'\n'.repeat(120_000)}x\`\`\``;
    const start = process.cpuUsage();
    const html = renderMarkdown(reply, { ...opts, maxLength: Infinity });
    const { user, system } = process.cpuUsage(start);
    expect(html.endsWith('x</code></pre>')).toBe(true);
    expect((user + system) / 1_000).toBeLessThan(1_000);
  });

  it('drops the blank lines at the end of a block and keeps the ones inside', () => {
    expect(renderMarkdown('```\na\n\nb\n\n\n```', opts)).toBe('<pre class="md-pre"><code>a\n\nb</code></pre>');
    expect(renderMarkdown('```\n\n\n```', opts)).toBe('<pre class="md-pre"><code></code></pre>');
  });
});
