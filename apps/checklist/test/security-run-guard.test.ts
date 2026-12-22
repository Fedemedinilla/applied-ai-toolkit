// A run JSON can come from another person, and every loaded or stored run goes through isRun(). It
// must refuse a value of another type that only prints like a valid one, because the rules compare
// the value itself, and a value nested so deep that the run can no longer be saved or exported.

import { describe, expect, it } from 'vitest';
import { ackPostChange, closeRun, parseRun, postChangePending, repairRun, serialiseRun, setState, type Run } from '../src/run.ts';
import { at, loadCatalogue, ok, runWith } from './helpers.ts';

const catalogue = loadCatalogue();

/** A run closed with every row but the payments one, then edited to say the site is a store. */
function closedWithoutPayments(platform: unknown): string {
  let run = runWith(catalogue, 'wordpress');
  for (const row of postChangePending(catalogue, run)) run = ok(ackPostChange(catalogue, run, row.id, true, at(1)));
  run = ok(closeRun(catalogue, run, at(2)));
  return serialiseRun({ ...run, profile: { ...run.profile, platform } } as Run);
}

describe('a loaded run with a profile value inside a list', () => {
  it('a store closed without the payments row is reopened when the platform is text', () => {
    const parsed = parseRun(closedWithoutPayments('woocommerce'));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(repairRun(catalogue, parsed.run).run.closedAt).toBeNull();
  });

  it('the same file with the platform in a list is refused, not loaded as closed', () => {
    expect(parseRun(closedWithoutPayments(['woocommerce']))).toEqual({ ok: false, reason: 'not_a_run' });
  });

  it('a feature in a list is refused', () => {
    const run = runWith(catalogue, 'wordpress');
    const edited = { ...run, profile: { ...run.profile, features: [['forms']] } } as unknown as Run;
    expect(parseRun(serialiseRun(edited)).ok).toBe(false);
  });
});

describe('a loaded run with a key the format does not have', () => {
  const run = serialiseRun(ok(setState(catalogue, runWith(catalogue, 'wordpress'), 'EXT-04', 'fail', at(0))));
  const withExtra = (where: 'the run' | 'a mark', value: string): string => {
    const edited = where === 'the run' ? run.replace('{', `{"extra": ${value},`) : run.replace('"state": "fail"', `"extra": ${value}, "state": "fail"`);
    expect(edited).not.toBe(run);
    return edited;
  };
  const nested = (depth: number): string => `${'['.repeat(depth)}${']'.repeat(depth)}`;

  it.each([
    ['the run', 4_000],
    ['the run', 20_000],
    ['a mark', 4_000],
    ['a mark', 20_000],
  ] as const)('nested lists inside %s, %i deep: the file is refused, or the run can be saved and exported', (where, depth) => {
    const parsed = parseRun(withExtra(where, nested(depth)));
    if (!parsed.ok) return;
    expect.soft(() => structuredClone(parsed.run)).not.toThrow();
    expect.soft(() => serialiseRun(parsed.run)).not.toThrow();
  });

  it.each(['the run', 'a mark'] as const)('a short value inside %s still loads', (where) => {
    expect(parseRun(withExtra(where, '{"note": ["kept", {"by": "another tool"}]}')).ok).toBe(true);
  });
});
