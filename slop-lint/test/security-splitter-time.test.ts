// The sentence splitter runs on every text the linter and the rewriter read, and it looks back at the
// word before each period. It used to run two patterns over the whole sentence so far for each one,
// which took more than the square of the line. CPU time, so a loaded machine does not fail the test.
import { describe, expect, it } from 'vitest';
import { splitSentences } from '../src/text.ts';

const cpuMs = (work: () => void): number => {
  const start = process.cpuUsage();
  work();
  const used = process.cpuUsage(start);
  return (used.user + used.system) / 1000;
};

describe('the time of the sentence splitter', () => {
  // A period that ends no sentence looks back at the word before it, so a long word and many of those periods meet.
  const hostile = 'a'.repeat(1800) + ' x.'.repeat(300);

  it('splits 2,700 characters of a long word and short periods in under half a second', () => {
    expect(splitSentences(hostile)).toHaveLength(1);
    expect(cpuMs(() => splitSentences(hostile))).toBeLessThan(500);
  }, 120_000);

  it('keeps the abbreviations, initials and letter names it reads today', () => {
    const texts = (s: string) => splitSentences(s).map((x) => x.text);
    expect(texts('Hablé con el Sr. Pérez. Fui.')).toEqual(['Hablé con el Sr. Pérez.', 'Fui.']);
    expect(texts('Elegí el plan B. Después volví.')).toEqual(['Elegí el plan B.', 'Después volví.']);
    expect(texts('El señor J. Pérez firmó. Listo.')).toEqual(['El señor J. Pérez firmó.', 'Listo.']);
    expect(texts('Vive en EE. UU. Ahora viaja.')).toEqual(['Vive en EE. UU.', 'Ahora viaja.']);
    // A letter outside the first Unicode plane is one letter, not two halves.
    expect(texts('Usá el plan 𝐁. Después volvé.')).toEqual(['Usá el plan 𝐁.', 'Después volvé.']);
  });
});
