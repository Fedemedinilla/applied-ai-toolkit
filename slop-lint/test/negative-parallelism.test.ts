// EST-01 in Spanish, word order. "No se trata solo de X, se trata de Y" is the usual Spanish order of
// the negative parallelism; the pattern read only "no se trata de solo X". The review of the labelled
// set of 4 December 2026 found it on email-es-07, whose English pair is reported. Every text is fictional.
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';

const est01 = (text: string) =>
  lint(text, { lang: 'es' })
    .findings.filter((f) => f.ruleId === 'EST-01')
    .map((f) => f.match);

describe('EST-01 in Spanish, "no se trata solo de"', () => {
  it('reports the adverb before "de" as it reports it after', () => {
    expect(est01('No se trata solo de diseño, se trata de resultados.')).toEqual(['No se trata solo de diseño, se trata de']);
    expect(est01('No se trata solamente de precio, sino de tiempo.')).toEqual(['No se trata solamente de precio, sino']);
    expect(est01('No se trata simplemente de un sitio: es tu vidriera.')).toEqual(['No se trata simplemente de un sitio: es']);
    expect(est01('No se trata de solo diseño, se trata de resultados.')).toEqual(['No se trata de solo diseño, se trata de']);
  });

  it('leaves a plain "no se trata solo de" with no second clause alone', () => {
    expect(est01('No se trata solo de eso.')).toEqual([]);
    expect(est01('No se trata solo de diseño: el cliente pidió el logo en SVG.')).toEqual([]);
  });
});
