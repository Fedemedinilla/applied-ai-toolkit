// A transition that tells the reader what comes next ("te cuento lo que hice, a ver si te sirve") is
// how people write. A throat-clearing opener ("en el dinámico mundo actual") is filler. slop-lint has
// to tell them apart: this file pins it on hand-picked pairs and measures it on the labelled set.
import { describe, expect, it } from 'vitest';
import { loadSets } from '../scripts/genre-eval.ts';
import { lint } from '../src/lint.ts';
import type { Genre, Lang } from '../src/types.ts';

const GENRES: readonly Genre[] = ['cover-letter', 'email', 'follow-up', 'whatsapp'];
const ids = (text: string, lang: Lang, genre: Genre) => lint(text, { lang, genre }).findings.map((f) => f.ruleId);

// Openings that link one part of a message to the next. A sentence of the set that starts with one,
// after an optional greeting, counts as a transition.
const TRANSITION = /^(?:(?:hola|hi|hey)[^,]*,\s*)?(?:te cuento|les cuento|te paso|te mando|a ver si|por eso|as[ií] que|adem[aá]s|de paso|por otro lado|en concreto|so\b|also\b|that['’]s why|here['’]s|in case|just to|by the way|quick update|to follow up)/i;

const FILLER_RULES = ['EST-04', 'LEX-01', 'LEX-03'];
const FILLER_OPENER = /^(?:en el (?:dinámico|cambiante|competitivo) mundo|en el mundo actual|hoy en día|in today['’]s|in the (?:ever-)?(?:evolving|changing|fast-paced))/i;

describe('a useful transition against filler', () => {
  it('leaves a transition alone and reports a throat-clearing opener, in every genre', () => {
    const pairs: Array<[Lang, string, string]> = [
      ['es', 'Te cuento lo que hice, a ver si te sirve.', 'En el dinámico mundo actual, los datos son clave.'],
      ['es', 'Por eso armé un tablero con las ventas de cada semana.', 'Hoy en día los datos lo son todo.'],
      ['en', "Here's what I did, in case it helps.", "In today's fast-paced world, data matters."],
      ['en', "That's why I built a dashboard for the weekly sales.", 'In the ever-changing landscape of retail, data matters.'],
    ];
    for (const genre of GENRES) {
      for (const [lang, transition, filler] of pairs) {
        expect(ids(transition, lang, genre), `${genre}: ${transition}`).toEqual([]);
        expect(ids(filler, lang, genre).some((id) => FILLER_RULES.includes(id)), `${genre}: ${filler}`).toBe(true);
      }
    }
  });

  it('reports no human sentence of the labelled set that opens with a transition', () => {
    const found: string[] = [];
    for (const set of loadSets(new URL('../fixtures', import.meta.url).pathname)) {
      for (const item of set.items) {
        for (const s of item.sentences) {
          if (s.slop || !TRANSITION.test(s.text)) continue;
          found.push(s.text);
          expect(ids(s.text, set.lang, set.genre), `${set.genre}/${item.id}: ${s.text}`).toEqual([]);
        }
      }
    }
    // 9 on 6 December 2026. The floor keeps the check from passing on an empty match.
    expect(found.length).toBeGreaterThanOrEqual(9);
  });

  it('reports every filler opener the labelled set marks as slop', () => {
    let count = 0;
    for (const set of loadSets(new URL('../fixtures', import.meta.url).pathname)) {
      for (const item of set.items) {
        for (const s of item.sentences) {
          if (!s.slop || !FILLER_OPENER.test(s.text)) continue;
          count++;
          expect(ids(s.text, set.lang, set.genre).some((id) => FILLER_RULES.includes(id)), `${set.genre}/${item.id}: ${s.text}`).toBe(true);
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(2);
  });
});
