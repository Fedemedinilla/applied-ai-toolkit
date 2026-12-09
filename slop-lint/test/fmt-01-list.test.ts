// FMT-01-LIST reports a list in a plain-text mail. The D3 review (4 December 2026) found that it
// reported each line of a list, so one human list of three items counted as three false positives
// (email-es-06 and email-en-06). A list is one choice the writer made: it is reported once, at its
// first item. Since 9 December 2026 a list of two or three items passes (T-11, see the last block).
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';

const list = (text: string, genre: 'email' | 'follow-up' = 'email') =>
  lint(text, { lang: 'es', genre }).findings.filter((f) => f.ruleId === 'FMT-01-LIST').map((f) => text.slice(f.start).split(/\r?\n/)[0]);

describe('FMT-01-LIST, once per list', () => {
  it('reports a list of four items once, at its first item, in email and follow-up', () => {
    const text = 'Hola Laura,\n\nMe faltan cuatro cosas:\n- el logo\n- los precios\n- las fotos\n- el dominio\n\nSaludos,\nAna\n';
    for (const genre of ['email', 'follow-up'] as const) expect(list(text, genre), genre).toEqual(['- el logo']);
  });

  it('reports two lists apart, and a list with blank lines between its items as one', () => {
    const two = 'Primero:\n1. el logo\n2. las fotos\n3. el texto\n4. el menú\n\nDespués va el texto del medio.\n\nY al final:\n* el dominio\n';
    expect(list(two)).toEqual(['1. el logo', '* el dominio']);
    expect(list('Falta:\n\n- el logo\n\n- las fotos\n\n- el texto\n\n- el menú\n')).toEqual(['- el logo']);
  });

  it('still reports a single item, and leaves bold and headings to FMT-01 at level 1', () => {
    expect(list('Falta una cosa:\n- el logo\n')).toEqual(['- el logo']);
    const bold = lint('El **jueves** lo vemos.\n- el logo\n- las fotos', { lang: 'es', genre: 'email' }).findings;
    expect(bold.filter((f) => f.ruleId === 'FMT-01').map((f) => f.level)).toEqual([1]);
  });
});

// T-11, decided by the maintainer on 9 December 2026. The Australian Government Style Manual,
// "Lists" (https://www.stylemanual.gov.au/structuring-content/lists, copied by hand on 9 December
// 2026): "Don't use a list if you have only one item", and "If you list more than 3 items in a
// sentence, consider breaking the sentence into a fragment list". Two or three items read as well
// in a sentence as in a list, so such a list passes; one item is not a list, and four or more is
// where a mail starts to read as a report (our reading of the second rule, SÍNTESIS).
describe('FMT-01-LIST, the short-list cut', () => {
  it.each([
    [1, ['- el logo']],
    [2, []],
    [3, []],
    [4, ['- el logo']],
    [5, ['- el logo']],
  ] as const)('with %i items reports %j', (n, expected) => {
    const items = ['el logo', 'los precios', 'las fotos', 'el dominio', 'el menú'].slice(0, n);
    expect(list(`Hola Laura,\n\nMe falta:\n${items.map((i) => `- ${i}`).join('\n')}\n\nSaludos,\nAna\n`)).toEqual(expected);
  });

  it('counts numbered items and blank lines between items the same way', () => {
    expect(list('Pasos:\n1. bajar\n\n2. descomprimir\n\n3. cargar\n')).toEqual([]);
    expect(list('Pasos:\n1. bajar\n2. descomprimir\n3. cargar\n4. probar\n')).toEqual(['1. bajar']);
  });

  it('judges each list by its own items', () => {
    const text = 'Primero:\n- el logo\n- las fotos\n\nDespués va el texto del medio.\n\nY al final:\n- el dominio\n';
    expect(list(text)).toEqual(['- el dominio']);
  });

  it('does not count a line of text between two lists as joining them', () => {
    const text = 'Primero:\n- el logo\n- las fotos\nY también:\n- el dominio\n- el correo\n';
    expect(list(text)).toEqual([]);
  });

  it('reads CRLF line ends, blank lines included, as plain line ends', () => {
    expect(list('Falta:\r\n- a\r\n\r\n- b\r\n\r\n- c\r\n')).toEqual([]);
    expect(list('Falta:\r\n- a\r\n\r\n- b\r\n\r\n- c\r\n\r\n- d\r\n')).toEqual(['- a']);
  });

  it('keeps an item that wraps onto an indented line as one item', () => {
    expect(list('Falta:\n- el logo, en alta\n  y con fondo blanco\n- las fotos\n')).toEqual([]);
    expect(list('Falta:\n- el logo\n  en alta\n- las fotos\n  del local\n- el dominio\n- el menú\n')).toEqual(['- el logo']);
  });

  it('stays linear on long runs of blank or indented lines', () => {
    // Measured 9 December 2026: with the lookbehind at the front, 40,000 blank lines took
    // 4 seconds on the regex alone, and the time grew with the square of the lines.
    for (const unit of [' \n', '  texto\n']) {
      const text = `Falta:\n- a\n${unit.repeat(40_000)}- b\n`;
      const started = performance.now();
      list(text);
      expect(performance.now() - started, JSON.stringify(unit)).toBeLessThan(3000);
    }
  });
});
