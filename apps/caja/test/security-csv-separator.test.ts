// Excel with Argentine regional settings opens a CSV with ";" as the separator. The export uses
// commas, so there a sentence is cut at its own ";" and what follows starts a cell. A sentence can
// be a message from a customer, pasted, and none of it may run as a formula.

import { describe, expect, it } from 'vitest';
import { escapeField, toCsv } from '../src/csv.ts';
import type { Row } from '../src/entry.ts';

const row = (sentence: string): Row => ({
  id: 'a',
  at: new Date(2026, 10, 3, 9, 0).toISOString(),
  kind: 'income',
  amount: 500,
  category: 'Ventas',
  keyword: null,
  sentence,
  literal: '500',
  approximate: false,
});

/** The cells of the export when ";" is the separator: a quote in the middle of a cell is text. */
const semicolonCells = (csv: string): string[] => csv.split('\r\n').flatMap((line) => line.split(';'));

describe('the export opened with ";" as the separator', () => {
  it.each([
    'vendí 500;=1+1;',
    'vendí 500, seña;=HYPERLINK(A1)',
    'cobré 500;+54 11',
    'cobré 500;@SUM(1)',
    'cobré 500; -5',
    'cobré 500;"=2+3;',
    'cobré 500;;=1+1;=2+2',
  ])('%j starts no formula cell', (sentence) => {
    for (const cell of semicolonCells(toCsv([row(sentence)]))) expect(cell).not.toMatch(/^[\s"]*[=+\-@]/u);
  });

  it('a ";" before plain text is written as typed', () => {
    expect(escapeField('vendí 500; seña 200; resto a fin de mes')).toBe('vendí 500; seña 200; resto a fin de mes');
  });
});
