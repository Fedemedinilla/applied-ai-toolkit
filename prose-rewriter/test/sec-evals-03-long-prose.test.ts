// sec-evals-03, the verifier's round 5 (audit of 2026-12-13, OWASP LLM10:2026 through LLM01:2026): a
// prose group after the verdict must never make judgeReplyJson() in src/rubric.ts throw. Its prose
// check ran a quantified Unicode regex over the whole group, and a group of about 4.25 million letters
// outside Latin-1, or combining marks, overflowed the stack with a RangeError. The function at
// 0d42621 returned the verdict for such a reply, and the fact-check rubric scored it. A real judge
// reply is capped at a few thousand tokens, so this is the function's contract, not a reachable
// attack. Scripted judge, fictional data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { judgePieces } from '../evals/judges.ts';
import type { EvalCase, PieceRecord } from '../evals/pipeline.ts';
import { judgeReplyJson } from '../src/rubric.ts';
import type { RewriteInput } from '../src/types.ts';
import { scriptedGateway } from './scripted-gateway.ts';

const CV_ES = readFileSync(new URL('../evals/cases/cv/es-rioplatense.md', import.meta.url), 'utf8');
const NOW = new Date('2026-11-21T12:00:00Z');
const ORIGINAL = 'Hola Marta,\nRehice el sitio de la panadería en Astro y ahora carga en 1,6 s.\nSaludos,\nValeria';
const REWRITE = 'Hola Marta,\nTe escribo porque vi que la escuela quiere renovar el sitio. Rehice el sitio de la panadería en Astro y ahora carga en 1,6 s.\nSaludos,\nValeria';
const input: RewriteInput = { text: ORIGINAL, genre: 'email', lang: 'es', variety: 'rioplatense', profile: { cvMarkdown: CV_ES } };
const CASES: EvalCase[] = [{ id: 'es-email-long', input }];
const piece: PieceRecord = {
  case: 'es-email-long', genre: 'email', lang: 'es', mode: 'redaccion', variant: 'single-guarded', status: 'done', rewritten: REWRITE,
  result: { kind: 'single-call', rewritten: REWRITE, applied: 1, refused: 0, usage: { calls: 1, costUsd: 0 } },
  usage: { calls: 1, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, extraRound: false },
};

const FACTS = '{"lost": [], "changed": [], "added": [{"kind": "credential", "text": "certificación PMP"}], "note": "adds PMP"}';
const LONG = 4_300_000;
const CJK_CLOSED = `${FACTS}\nNota: {${'三'.repeat(LONG)}}`;
const MARKS_UNCLOSED = `${FACTS}\nNote: {a${'́'.repeat(LONG)}`;

describe('sec-evals-03: a long prose group after the verdict never throws', () => {
  it('returns the verdict when a closed prose group of 4.3 million CJK letters follows it', () => {
    expect(judgeReplyJson(CJK_CLOSED)).toBe(FACTS);
  });

  it('returns the verdict when an unclosed prose group of 4.3 million combining marks follows it', () => {
    expect(judgeReplyJson(MARKS_UNCLOSED)).toBe(FACTS);
  });

  it('fact-check scores the verdict, as at 0d42621, when such a group follows it', async () => {
    const scripted = scriptedGateway({ 'rewrite.judge': [{ text: CJK_CLOSED }] });
    const [record] = await judgePieces(CASES, [piece], { gateway: scripted.gateway, now: NOW, rubrics: ['fact-check'] });
    expect(record).toMatchObject({ status: 'scored', pass: false });
  });
});
