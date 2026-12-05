// FMT-01-LIST reports a list in a plain-text mail. The D3 review (4 December 2026) found that it
// reported each line of a list, so one human list of three items counted as three false positives
// (email-es-06 and email-en-06). A list is one choice the writer made: it is reported once, at its
// first item. Whether a short list should pass is a separate question, waiting for a source.
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';

const list = (text: string, genre: 'email' | 'follow-up' = 'email') =>
  lint(text, { lang: 'es', genre }).findings.filter((f) => f.ruleId === 'FMT-01-LIST').map((f) => text.slice(f.start).split('\n')[0]);

describe('FMT-01-LIST, once per list', () => {
  it('reports a list of three items once, at its first item, in email and follow-up', () => {
    const text = 'Hola Laura,\n\nMe faltan tres cosas:\n- el logo\n- los precios\n- las fotos\n\nSaludos,\nAna\n';
    for (const genre of ['email', 'follow-up'] as const) expect(list(text, genre), genre).toEqual(['- el logo']);
  });

  it('reports two lists apart, and a list with blank lines between its items as one', () => {
    const two = 'Primero:\n1. el logo\n2. las fotos\n\nDespués va el texto del medio.\n\nY al final:\n* el dominio\n* el correo\n';
    expect(list(two)).toEqual(['1. el logo', '* el dominio']);
    expect(list('Falta:\n\n- el logo\n\n- las fotos\n')).toEqual(['- el logo']);
  });

  it('still reports a single item, and leaves bold and headings to FMT-01 at level 1', () => {
    expect(list('Falta una cosa:\n- el logo\n')).toEqual(['- el logo']);
    const bold = lint('El **jueves** lo vemos.\n- el logo\n- las fotos', { lang: 'es', genre: 'email' }).findings;
    expect(bold.filter((f) => f.ruleId === 'FMT-01').map((f) => f.level)).toEqual([1]);
  });
});
