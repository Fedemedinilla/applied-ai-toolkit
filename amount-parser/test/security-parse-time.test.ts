// parseAmount runs on what a person types or pastes, in the browser of Caja or in a server that reads
// notes. Until 2026-12-27 each long text below took from 5 to 43 s of CPU: four steps read the whole
// sentence again for every figure or every marker in it. The test compares two lengths of the same text
// instead of setting a limit in milliseconds, because Stryker's instrumented code is several times
// slower and went past a limit of one second with nothing wrong in the parser. So it finds a step that
// reads the text again for each word, and not a parser that is slower by the same factor at any length.
import { describe, expect, it } from 'vitest';
import { parseAmount } from '../src/index.ts';

const cpuMs = (work: () => void): number => {
  const start = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
};

/** The least of several runs, since a pause or a compilation only ever adds time. */
const leastCpuMs = (text: string, runs: number): number =>
  Math.min(...Array.from({ length: runs }, () => cpuMs(() => parseAmount(text))));

/** Eight times the text takes about 8 times the time when each word is read once, and up to 64 when the
 * whole text is read again for each word. Measured on 2026-12-29 on a busy machine with 4 cores: 4 to 12
 * with the parser as it is, and 39 or more with one of those steps back. */
const LONGER = 8;
const LIMIT = 24;

describe('the time of a long text', () => {
  it.each<[string, number, (times: number) => string]>([
    ['correction markers with no figure before them', 32_000, (times) => 'no '.repeat(times)],
    ['small figures after "el"', 16_000, (times) => 'el 5 '.repeat(times)],
    ['small figures that may be hours', 16_000, (times) => 'a las 8 '.repeat(times)],
    ['figures after a price per unit', 24_000, (times) => `3 x 500 c/u ${'y 5000 '.repeat(times)}`],
  ])('%s: grows with the length, not with its square', (_what, times, build) => {
    const short = build(times / LONGER);
    parseAmount(short);
    expect(leastCpuMs(build(times), 2) / leastCpuMs(short, 3)).toBeLessThan(LIMIT);
  }, 120_000);

  it('the figures after a price per unit are still added up to the word that stops them', () => {
    expect(parseAmount('3 tortas a 500 c/u y 1000 de envío mas 200 de caja')?.value).toBe(2700);
    expect(parseAmount('3 tortas a 500 c/u y 1000 de envío, me deben 200')?.value).toBe(2500);
    // With no "y" or "mas" before it, a figure is not added.
    expect(parseAmount('3 tortas a 500 c/u 1000 de envío')?.value).toBe(1500);
    expect(parseAmount('compré 3 tortas a 500 c/u pagando 2000')?.value).toBe(1500);
  });
});
