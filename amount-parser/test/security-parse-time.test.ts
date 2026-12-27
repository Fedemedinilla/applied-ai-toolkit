// parseAmount runs on what a person types or pastes, in the browser of Caja or in a server that reads
// notes. Until 2026-12-27 each text below took from 5 to 43 s of CPU: four steps
// read the whole sentence again for every figure or every marker in it. The limit is on CPU time, so
// a busy machine does not fail it.
import { describe, expect, it } from 'vitest';
import { parseAmount } from '../src/index.ts';

const cpuMs = (work: () => void): number => {
  const start = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
};

describe('the time of a long text', () => {
  it.each([
    ['correction markers with no figure before them', 'no '.repeat(32_000)],
    ['small figures after "el"', 'el 5 '.repeat(16_000)],
    ['small figures that may be hours', 'a las 8 '.repeat(16_000)],
    ['figures after a price per unit', `3 x 500 c/u ${'y 5000 '.repeat(24_000)}`],
  ])('%s: under a second', (_what, text) => {
    parseAmount('gasté 20 mil en nafta');
    expect(cpuMs(() => parseAmount(text))).toBeLessThan(1000);
  }, 120_000);

  it('the figures after a price per unit are still added up to the word that stops them', () => {
    expect(parseAmount('3 tortas a 500 c/u y 1000 de envío mas 200 de caja')?.value).toBe(2700);
    expect(parseAmount('3 tortas a 500 c/u y 1000 de envío, me deben 200')?.value).toBe(2500);
    // With no "y" or "mas" before it, a figure is not added.
    expect(parseAmount('3 tortas a 500 c/u 1000 de envío')?.value).toBe(1500);
    expect(parseAmount('compré 3 tortas a 500 c/u pagando 2000')?.value).toBe(1500);
  });
});
