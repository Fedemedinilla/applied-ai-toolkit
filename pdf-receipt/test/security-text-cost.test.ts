// The customer who writes an order's note picks its shape, and the receipt may be built in a
// serverless function. Text with no spaces must cost in proportion to its length, not to its square.

import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { toWinAnsiLine, toWinAnsiParagraphs } from '../src/index.ts';
import { wrap } from '../src/text.ts';

const doc = await PDFDocument.create();
const regular = await doc.embedFont(StandardFonts.Helvetica);

/** Characters handed to the font while `text` wraps at about the width of the notes box. */
function measured(text: string): number {
  let characters = 0;
  const font = {
    widthOfTextAtSize(s: string, size: number): number {
      characters += s.length;
      return regular.widthOfTextAtSize(s, size);
    },
  };
  wrap(font, text, 10, 500);
  return characters;
}

describe('a note with no spaces', () => {
  it('one long word is measured in proportion to its length', () => {
    // Twice the word may measure twice the characters, with room to spare. Measuring what is left
    // of the word before each line measures four times as many.
    expect(measured('x'.repeat(20_000)) / measured('x'.repeat(10_000))).toBeLessThan(2.5);
  });

  it('a long word next to short ones is measured in proportion to its length too', () => {
    const note = (n: number) => `ref ${'x'.repeat(n)} gracias`;
    expect(measured(note(20_000)) / measured(note(10_000))).toBeLessThan(2.5);
  });
});

describe('a note made of fraction signs', () => {
  // CPU time of this process, so that other work on the machine does not count. The rule that puts
  // a space between "1" and a fraction reads the end of the text written so far.
  it('100,000 of them take well under two seconds', () => {
    toWinAnsiLine('\u2153'.repeat(100));
    const start = process.cpuUsage();
    const line = toWinAnsiLine('\u2153'.repeat(100_000));
    const { user, system } = process.cpuUsage(start);
    expect(line).toEqual({ text: Array(100_000).fill('1/3').join(' '), dropped: 0 });
    expect((user + system) / 1_000).toBeLessThan(2_000);
  });
});

describe('a note that starts with a run of blank lines', () => {
  it('300,000 of them take well under two seconds', () => {
    const start = process.cpuUsage();
    const note = toWinAnsiParagraphs(`${'\n'.repeat(300_000)}Tocar el timbre\n\nPortón gris\n\n`);
    const { user, system } = process.cpuUsage(start);
    expect(note).toEqual({ paragraphs: ['Tocar el timbre', '', 'Portón gris'], dropped: 0 });
    expect((user + system) / 1_000).toBeLessThan(2_000);
  });
});

describe('a letter under a pile of combining marks', () => {
  // Marks of two kinds that take turns. Normalization sorts them, and sorting a run of them costs
  // the square of its length.
  const pile = `a${'\u0301\u0316'.repeat(50_000)}`;

  it.each([
    ['a one-line field', () => toWinAnsiLine(pile).text],
    ['a note', () => toWinAnsiParagraphs(pile).paragraphs.join('\n')],
  ])('100,000 marks in %s take well under a second', (_name, clean) => {
    const start = process.cpuUsage();
    const text = clean();
    const { user, system } = process.cpuUsage(start);
    expect(text).toBe('\u00E1');
    expect((user + system) / 1_000).toBeLessThan(1_000);
  });

  it('an accent still joins its letter behind 29 other marks', () => {
    const text = `Jose${'\u0316'.repeat(29)}\u0301`;
    expect(toWinAnsiLine(text)).toEqual({ text: 'Jos\u00E9', dropped: 0 });
    expect(toWinAnsiParagraphs(text)).toEqual({ paragraphs: ['Jos\u00E9'], dropped: 0 });
  });
});
