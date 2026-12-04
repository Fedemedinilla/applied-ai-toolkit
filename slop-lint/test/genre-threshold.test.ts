// D3, decided by the maintainer on 4 December 2026: a genre profile leaves experimental when the
// labelled set shows no level 1 finding on its human texts and at most 2 % of its human sentences
// reported at level 2. This test reads the set each run, so a profile's flag cannot drift from what
// the set measures: a change that pushes a profile over the threshold, or under it, fails here until
// genres.ts says so too.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluate, LABELED_GENRES, loadSets } from '../scripts/genre-eval.ts';
import { EXPERIMENTAL_EXIT, GENRE_PROFILES, HELD_EXPERIMENTAL } from '../src/genres.ts';

const sets = loadSets(fileURLToPath(new URL('../fixtures', import.meta.url)));
const result = evaluate(sets);

/** Whether a genre meets the D3 criterion on the labelled set. */
function meets(genre: (typeof LABELED_GENRES)[number]): boolean {
  const human = result.human.find((h) => h.genre === genre);
  const level2 = result.levels.find((l) => l.genre === genre && l.level === 2);
  if (human === undefined || level2 === undefined) throw new Error(`${genre}: not in the report`);
  return human.level1Findings === 0 && level2.fpRate.num <= EXPERIMENTAL_EXIT.maxLevel2FalsePositiveRate * level2.fpRate.den;
}

const humanSentences = (genre: string, lang: string) =>
  sets
    .filter((s) => s.genre === genre && s.lang === lang)
    .flatMap((s) => s.items.filter((i) => i.kind === 'human'))
    .reduce((n, i) => n + i.sentences.length, 0);

describe('leaving experimental (D3)', () => {
  it('marks a profile experimental exactly when it misses the threshold or a decision holds it', () => {
    for (const genre of LABELED_GENRES) {
      const expected = !meets(genre) || HELD_EXPERIMENTAL[genre] !== undefined;
      expect(GENRE_PROFILES[genre].experimental, genre).toBe(expected);
    }
  });

  it('holds whatsapp only while the human set of one of its languages is too small to bound a 2 % rate', () => {
    // With 0 false positives, ruling out a 2 % rate at 95 % confidence takes 149 sentences:
    // ln(0.05) / ln(0.98) = 148.3. Each language needs its own 149, so English sentences cannot
    // stand in for Spanish ones. Once both reach that, the hold has to be reviewed.
    expect(Object.keys(HELD_EXPERIMENTAL)).toEqual(['whatsapp']);
    expect(Math.min(humanSentences('whatsapp', 'es'), humanSentences('whatsapp', 'en'))).toBeLessThan(149);
  });

  it('keeps the cover letter, the catalog as it is, out of the question', () => {
    expect(GENRE_PROFILES['cover-letter'].experimental).toBe(false);
  });
});
