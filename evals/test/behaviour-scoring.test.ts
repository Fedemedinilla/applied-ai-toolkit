// Nothing incomplete counts as good: the gate refuses a run with a hole on either side, and extraction
// fails a nested value that is only partly right. Through the public entry, with fictional data.
import { describe, expect, it } from 'vitest';
import { extraction, gate, scoreItems, type RunResult, type StoredRun } from '../src/index.ts';

/** Forty cases, the first thirty passing, with `unscored` set on the last one. */
function run(label: string, unscored?: 'failed' | 'no-output'): StoredRun {
  const results: RunResult[] = Array.from({ length: 40 }, (_, i) => ({ case: `case-${i + 1}`, sample: 1, status: 'scored', pass: i < 30, metrics: {} }));
  if (unscored) results[39] = { case: 'case-40', sample: 1, status: unscored, pass: null, metrics: {} };
  return { format: 'evals-run/1', rubric: { name: 'r', version: '1' }, label, results, tables: [] };
}

describe('the gate refuses a result with nothing to score, on either side and of either kind', () => {
  it.each(['failed', 'no-output'] as const)('%s', (status) => {
    expect(() => gate(run('main'), run('pr', status))).toThrow(/the candidate has/);
    expect(() => gate(run('main', status), run('pr'))).toThrow(/the baseline has/);
    expect(gate(run('main'), run('pr', status), { allowMissing: true }).candidate.scored).toBe(39);
  });
});

describe('extraction compares nested values exactly, not as a prefix or a subset', () => {
  const passes = (expected: Record<string, unknown>, output: unknown) =>
    scoreItems(extraction, 'x', [{ case: 'a', output: JSON.stringify(output), expected }]).results[0]!.pass;

  it('an array that lacks an element is wrong', () => {
    expect(passes({ days: ['tue', 'wed'] }, { days: ['tue'] })).toBe(false);
  });

  it('an object with a key more or a key less is wrong', () => {
    expect(passes({ slot: { day: 'tue' } }, { slot: { day: 'tue', hour: 10 } })).toBe(false);
    expect(passes({ slot: { day: 'tue', hour: 10 } }, { slot: { day: 'tue' } })).toBe(false);
    expect(passes({ slot: { day: 'tue', hour: 10 } }, { slot: { hour: 10, day: 'tue' } })).toBe(true);
  });
});
