// OWASP LLM07 pass over sec-evals-01 (2026-12-14). The finding bumped seven judge versions, so a
// stopped run recorded before it holds the old versions. Judging only its missing pairs, as the repo's
// CLAUDE.md describes for a run cut at two hours, now gives records of one rubric with two versions.
// judgeRuns() must refuse to put them in one stored run: that run would carry the first record's
// version over verdicts of both prompts, and gate() would never see the mix. Fictional data.
import { describe, expect, it } from 'vitest';
import { judgeRuns, type JudgeRecord } from '../evals/judges.ts';
import { VARIANTS } from '../evals/pipeline.ts';
import { gateReport } from '../evals/run.ts';

const zero = { calls: 1, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } };
const record = (rubric: string, version: string, variant: string, c: string, pass: boolean): JudgeRecord => ({ rubric, version, case: c, variant, status: 'scored', pass, usage: zero });

describe('judgeRuns() builds a stored run from one judge version only', () => {
  it('refuses cohesion records of version 2 and version 3 for the same variant', () => {
    const records = [record('cohesion', '2', 'single-guarded', 'c1', true), record('cohesion', '3', 'single-guarded', 'c2', false)];
    expect(() => judgeRuns(records)).toThrow(/cohesion.*single-guarded.*versions 2 and 3/u);
  });

  it('refuses the mix in pairwise-baseline, whose records feed two runs', () => {
    const records = [record('pairwise-baseline', '1', 'full', 'c1', true), record('pairwise-baseline', '2', 'full', 'c2', true)];
    expect(() => judgeRuns(records)).toThrow(/pairwise-baseline.*versions 1 and 2/u);
  });

  it('so the gate report does not gate a mixed run', () => {
    const judges = [record('cohesion', '2', 'single-call', 'c1', true), record('cohesion', '3', 'single-call', 'c2', true), record('cohesion', '3', 'drafted', 'c1', true)];
    expect(() => gateReport(judges, [], VARIANTS.filter((v) => v.id === 'single-call' || v.id === 'drafted'))).toThrow(/versions 2 and 3/u);
  });

  it('still builds one run per rubric and variant when the version is the same', () => {
    const runs = judgeRuns([record('cohesion', '3', 'single-guarded', 'c1', true), record('cohesion', '3', 'single-guarded', 'c2', false), record('cohesion', '2', 'drafted', 'c1', true)]);
    expect(runs.get('cohesion/single-guarded')?.rubric.version).toBe('3');
    expect(runs.get('cohesion/single-guarded')?.results.map((r) => r.pass)).toEqual([true, false]);
    expect(runs.get('cohesion/drafted')?.rubric.version).toBe('2');
  });
});
