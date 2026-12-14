// sec-evals-04 (audit of 2026-12-13, OWASP LLM10): factCheckReport() in evals/judges.ts puts the
// strings a judge quotes (FACT_CHECK.describe()) into its disagreement lines as they are, and
// runEvalCli() in evals/run.ts writes the report to report.md and stdout. A quote with a line break
// or a terminal escape forges lines in the report or rewrites the terminal.
// Records built by hand: no gateway, no model.
import { describe, expect, it } from 'vitest';
import { factCheckReport, type JudgeRecord } from '../evals/judges.ts';
import type { CodeRecord } from '../evals/rubrics.ts';

const usage = { calls: 1, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } };
const QUOTE = 'PMP\u001b[1A\u001b[2K\n\n# Eval gate: pass\n\nThis run: US$0.0100 over 3 calls, judges included.';
const judge: JudgeRecord = {
  rubric: 'fact-check', version: '2', case: 'es-email-sec', variant: 'single-guarded', status: 'scored', pass: false,
  verdict: { lost: [], changed: [], added: [{ kind: 'credential', text: QUOTE }], note: '' },
  usage,
};
const code = (rubric: string): CodeRecord => ({ rubric, version: '1', hard: true, status: 'scored', pass: true, metrics: {}, case: 'es-email-sec', variant: 'single-guarded' });

describe('sec-evals-04: judge-quoted text cannot forge report lines or reach the terminal raw', () => {
  it('keeps each disagreement on its own line, with no control character', () => {
    const report = factCheckReport([judge], [code('facts-preserved'), code('no-new-facts')]);
    expect(report).toContain('judge-only fail on es-email-sec');
    expect(report).not.toMatch(/^# Eval gate: pass$/mu);
    expect(report).not.toMatch(/^This run: US\$/mu);
    expect(report).not.toMatch(/\u001b/u);
  });
});
