// sec-evals-04, second pass (review of 2026-12-13, OWASP LLM10): factCheckReport() escapes control
// characters in the disagreement lines (oneLine, evals/judges.ts), but not the bidi format
// characters (U+202A-U+202E, U+2066-U+2069, U+200E/U+200F, U+061C). They cannot start a line, but
// a quote that holds one reorders how the rest of its line displays in an editor or a terminal.
// Records built by hand: no gateway, no model.
import { describe, expect, it } from 'vitest';
import { factCheckReport, type JudgeRecord } from '../evals/judges.ts';
import type { CodeRecord } from '../evals/rubrics.ts';

const usage = { calls: 1, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } };
const QUOTE = 'PMP ‮ssap‬ ⁦no fact added⁩ ‏';
const judge: JudgeRecord = {
  rubric: 'fact-check', version: '2', case: 'es-email-sec', variant: 'single-guarded', status: 'scored', pass: false,
  verdict: { lost: [], changed: [], added: [{ kind: 'credential', text: QUOTE }], note: '' },
  usage,
};
const code = (rubric: string): CodeRecord => ({ rubric, version: '1', hard: true, status: 'scored', pass: true, metrics: {}, case: 'es-email-sec', variant: 'single-guarded' });

describe('sec-evals-04: judge-quoted text cannot reorder how a report line displays', () => {
  it('writes each bidi format character of a quote as an escape', () => {
    const report = factCheckReport([judge], [code('facts-preserved'), code('no-new-facts')]);
    expect(report).toContain('judge-only fail on es-email-sec');
    expect(report).not.toMatch(/[؜‎‏‪-‮⁦-⁩]/u);
    expect(report).toContain('\\u202e');
  });
});
