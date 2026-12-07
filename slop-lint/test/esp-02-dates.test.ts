// ESP-02 asks for anchors: numbers, tools, proper nouns, years. A date is one. English writes a month
// or a weekday with a capital, so "November" and "Friday" already counted; Spanish writes them in
// lowercase (RAE, Ortografía de la lengua española, 2010, on the names of months and days), so "noviembre" and "viernes" did
// not, and a Spanish text with the same facts read as vaguer. The D3 audit of 2026-12-04 found it was
// the only cause of the false positive on follow-up-es-04.
import { describe, expect, it } from 'vitest';
import { loadSets } from '../scripts/genre-eval.ts';
import { lint } from '../src/lint.ts';
import { countAnchors, extractAnchors } from '../src/text.ts';

describe('ESP-02 reads a Spanish date as an anchor', () => {
  it('counts a lowercase Spanish month or weekday, as English counts a capitalized one', () => {
    expect(countAnchors('Lo entrego en diciembre.', 'es')).toBe(1);
    expect(countAnchors('Te mando el detalle el viernes.', 'es')).toBe(1);
    expect(countAnchors('Arrancamos el miércoles y termina en setiembre.', 'es')).toBe(2);
    expect(countAnchors('I deliver it in December.', 'en')).toBe(1);
    expect(extractAnchors('Te mando el detalle el viernes.', 'es')).toEqual(['viernes']);
  });

  it('leaves alone a word that only contains a month or a day', () => {
    expect(countAnchors('Es una mayoría clara.', 'es')).toBe(0);
    expect(countAnchors('Lo hago con marzipan.', 'es')).toBe(0);
    // "mayo" and "marzo" in English text are not months: English capitalizes them.
    expect(countAnchors('Add mayo to the sandwich.', 'en')).toBe(0);
  });

  it('no longer reports follow-up-es-04, a human follow-up full of dates', () => {
    const sets = loadSets(new URL('../fixtures', import.meta.url).pathname);
    const item = sets.flatMap((s) => s.items).find((i) => i.id === 'follow-up-es-04');
    expect(item).toBeDefined();
    if (item === undefined) return;
    const options = { lang: 'es', genre: 'follow-up', ...(item.variety === undefined ? {} : { variety: item.variety }), ...(item.previous === undefined ? {} : { previous: item.previous }) } as const;
    const ids = lint(item.text, options).findings.map((f) => f.ruleId);
    expect(ids).not.toContain('ESP-02');
  });

  it('counts a weekday typed without its accent, as a chat often types it', () => {
    expect(countAnchors('Nos vemos el miercoles y el sabado.', 'es')).toBe(2);
  });

  it('counts a date once at the start of a sentence or in capitals', () => {
    expect(countAnchors('Viernes arrancamos con el sitio.', 'es')).toBe(1);
    expect(countAnchors('Arrancamos el MIÉRCOLES.', 'es')).toBe(1);
  });

  it('leaves a Spanish month or weekday alone in English text', () => {
    expect(countAnchors('The cafe calls it the domingo special.', 'en')).toBe(0);
    expect(countAnchors('Add marzo to it.', 'en')).toBe(0);
  });
});
