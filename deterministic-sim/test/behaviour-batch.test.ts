// The batch as the README shows it: the printed report of the default command, the figure the
// README gives for 1,000 runs, nearest-rank percentiles, the policy at its last affordable roll and
// the longest seeds the command accepts.

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distribution, fixedDicePolicy, REFERENCE_POLICY, reportHash, runBatch, start, type State } from '../src/index.ts';

const CLI = fileURLToPath(new URL('../batch.ts', import.meta.url));
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

describe('the printed report', () => {
  it('holds the three summaries, the score histogram and the report hash', () => {
    const report = runBatch({ runs: 40, seedPrefix: 'batch', policy: REFERENCE_POLICY });
    const run = cli('--runs', '40');
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const d = report.score;
    expect(run.stdout).toContain('40 runs, policy roll-3, ruleset dice-1, seeds batch-0 ...');
    expect(run.stdout).toContain(`score       min ${d.min}  p10 ${d.p10}  p50 ${d.p50}  p90 ${d.p90}  max ${d.max}  mean ${(d.mean100 / 100).toFixed(2)}\n`);
    expect(run.stdout).toMatch(/^busts {7}min /mu);
    expect(run.stdout).toMatch(/^chips left {2}min /mu);
    const counts = [...run.stdout.matchAll(/^ *\d+-\d+ +(\d+) #*$/gmu)].map((m) => Number(m[1]));
    expect(counts).toEqual(d.histogram.counts);
    expect(run.stdout).toContain(`\nreport hash ${reportHash(report)}  (`);
  });

  it('gives the hash the README states for 1,000 runs of the reference policy', () => {
    expect(reportHash(runBatch({ runs: 1_000, seedPrefix: 'batch', policy: REFERENCE_POLICY }))).toMatch(/^872e88eea3451bb8/u);
  });
});

describe('nearest-rank percentiles', () => {
  it('round the rank up when it falls between two values', () => {
    // Ranks 0.3, 1.5 and 2.7 of three values: the 1st, 2nd and 3rd.
    expect(distribution([10, 20, 30], 10)).toMatchObject({ p10: 10, p50: 20, p90: 30 });
  });
});

describe('a fixed-dice policy', () => {
  it('rolls while the chips pay for it, the last chips included', () => {
    const state: State = { ...start('policy'), chips: 3 };
    expect(fixedDicePolicy(3).choose(state)).toEqual({ kind: 'roll', dice: 3 });
    expect(fixedDicePolicy(3).choose({ ...state, chips: 2 })).toEqual({ kind: 'rest' });
  });
});

describe('--seed-prefix at the length limit', () => {
  // A seed is "<prefix>-<index>", and a seed has at most 128 characters.
  it('accepts seeds of 128 characters', () => {
    const run = cli('--runs', '2', '--seed-prefix', 'a'.repeat(126));
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
  });

  it('exits 2 with one line when only the last seed is too long', () => {
    const run = cli('--runs', '11', '--seed-prefix', 'a'.repeat(126));
    expect(run.status).toBe(2);
    expect(run.stderr.trim().split('\n')).toEqual(['--seed-prefix makes seeds of 129 characters; a seed has at most 128']);
    expect(run.stdout).toBe('');
  });
});
