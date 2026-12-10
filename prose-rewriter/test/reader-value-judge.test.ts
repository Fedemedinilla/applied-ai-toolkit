// The reader-value judge (decision of 2026-11-21): the human review of 2026-11-20 found rewrites
// that read like "the CV in fewer words". This judge asks what the review asked. Fictional data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { JUDGE_RUBRICS, judgePieces, judgeRuns, READER_VALUE } from '../evals/judges.ts';
import type { EvalCase, PieceRecord } from '../evals/pipeline.ts';
import type { RewriteInput } from '../src/types.ts';
import { scriptedGateway } from './scripted-gateway.ts';

const CV_ES = readFileSync(new URL('../evals/cases/cv/es-rioplatense.md', import.meta.url), 'utf8');
const NOW = new Date('2026-11-21T12:00:00Z');
const ORIGINAL = 'Hola Marta,\nRehice el sitio de la panadería en Astro y ahora carga en 1,6 s.\nSaludos,\nValeria';
const REWRITE = 'Hola Marta,\nTe escribo porque vi que la escuela quiere renovar el sitio, y me gustaría ayudarlos con eso. Rehice el sitio de la panadería en Astro y ahora carga en 1,6 s; algo así podría hacer con el de ustedes.\nSaludos,\nValeria';
const input: RewriteInput = { text: ORIGINAL, genre: 'email', lang: 'es', variety: 'rioplatense', profile: { cvMarkdown: CV_ES } };
const CASES: EvalCase[] = [{ id: 'es-email-reader', input }];
const piece: PieceRecord = {
  case: 'es-email-reader',
  genre: 'email',
  lang: 'es',
  mode: 'redaccion',
  variant: 'single-guarded',
  status: 'done',
  rewritten: REWRITE,
  result: { kind: 'single-call', rewritten: REWRITE, applied: 1, refused: 0, usage: { calls: 1, costUsd: 0 } },
  usage: { calls: 1, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, extraRound: false },
};

describe('the reader-value judge', () => {
  it('runs before the fact check, on the judge task', () => {
    expect(JUDGE_RUBRICS.map((r) => r.name).slice(-2)).toEqual(['reader-value', 'fact-check']);
    expect(READER_VALUE.instructions).toMatch(/something the CV alone does not/u);
    expect(READER_VALUE.instructions).toMatch(/the CV in fewer words/u);
    expect(READER_VALUE.instructions).toMatch(/Do not reward length/u);
    // Run of 2026-11-21: version 1 failed 12 of 14 for not knowing more about the reader than anyone
    // had told it. Version 2 judges with what the message and the fact sheet give.
    expect(READER_VALUE.version).toBe('3');
    expect(READER_VALUE.instructions).toMatch(/do not ask for knowledge of the reader that neither the message nor the fact sheet gives/iu);
  });

  it('reads the message next to the CV it goes with, and scores the answer', async () => {
    const scripted = scriptedGateway({ 'rewrite.judge': [{ text: 'Here it is: {"pitch": true, "gives": true, "note": "says why and links the result to the school"} done' }] });
    const records = await judgePieces(CASES, [piece], { gateway: scripted.gateway, now: NOW, rubrics: ['reader-value'] });
    scripted.assertDone();
    expect(records.map((r) => [r.rubric, r.status, r.pass])).toEqual([['reader-value', 'scored', true]]);
    const user = String(scripted.calls[0]!.request.messages[0]?.content);
    expect(user).toContain('Rehice el sitio de la Panadería Los Álamos en Astro');
    expect(user).toContain('me gustaría ayudarlos con eso');
  });

  it('fails a message that only restates the CV', async () => {
    const scripted = scriptedGateway({ 'rewrite.judge': [{ text: JSON.stringify({ pitch: true, gives: false, note: 'a list of CV facts' }) }] });
    const records = await judgePieces(CASES, [piece], { gateway: scripted.gateway, now: NOW, rubrics: ['reader-value'] });
    expect(records[0]).toMatchObject({ rubric: 'reader-value', status: 'scored', pass: false });
  });
});

// Version 3 (run of 2026-12-10): version 2 asked every message for a pitch, and failed 14 of the 24
// good texts of the set, among them a sketch sent to a current client, a maintenance notice and an
// interview confirmation. Version 3 first says whether the message is a pitch; one that is not has
// nothing to pitch, so it passes, and the record says so.
describe('the reader-value judge, version 3: a message with no pitch to make', () => {
  const judgeWith = async (verdict: unknown) => {
    const scripted = scriptedGateway({ 'rewrite.judge': [{ text: JSON.stringify(verdict) }] });
    const records = await judgePieces(CASES, [piece], { gateway: scripted.gateway, now: NOW, rubrics: ['reader-value'] });
    scripted.assertDone();
    return { record: records[0]!, system: scripted.calls[0]!.request.system.join('\n') };
  };

  it('is version 3, and asks first whether the message is a pitch', () => {
    expect(READER_VALUE.version).toBe('3');
    expect(READER_VALUE.instructions).toMatch(/First, is the message a pitch\?/u);
    expect(READER_VALUE.instructions).toMatch(/confirms an interview/u);
    expect(READER_VALUE.instructions).toMatch(/"pitch": true or false, "gives": true or false, "note": string/u);
  });

  it('passes a message that is no pitch, and records that it is none', async () => {
    const { record, system } = await judgeWith({ pitch: false, gives: false, note: 'an interview confirmation' });
    expect(system).toMatch(/First, is the message a pitch\?/u);
    expect(record).toMatchObject({ rubric: 'reader-value', version: '3', status: 'scored', pass: true, verdict: { pitch: false } });
  });

  it('still fails a pitch that gives nothing the CV does not', async () => {
    const { record } = await judgeWith({ pitch: true, gives: false, note: 'a list of CV facts' });
    expect(record).toMatchObject({ status: 'scored', pass: false, verdict: { pitch: true } });
  });

  it('passes a pitch that gives the reader something', async () => {
    const { record } = await judgeWith({ pitch: true, gives: true, note: 'says why and what she would do' });
    expect(record).toMatchObject({ status: 'scored', pass: true, verdict: { pitch: true } });
  });

  it('marks a no-pitch pass in the stored run, so a report can count it apart from a pitch that gives', async () => {
    const none = await judgeWith({ pitch: false, gives: false, note: 'an interview confirmation' });
    const gives = await judgeWith({ pitch: true, gives: true, note: 'says why' });
    expect(none.record.detail).toBe('no pitch');
    expect(gives.record.detail).toBeUndefined();
    const run = judgeRuns([none.record]).get(`reader-value/${piece.variant}`);
    expect(run?.results[0]).toMatchObject({ pass: true, detail: 'no pitch' });
  });

  it('counts a reply without "pitch" as failed, never as a pass', async () => {
    const { record } = await judgeWith({ gives: true, note: 'version 2 shape' });
    expect(record.status).toBe('failed');
  });
});
