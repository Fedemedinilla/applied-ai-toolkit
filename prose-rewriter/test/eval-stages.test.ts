// What a piece records per stage, offline over the scripted gateway: the tokens of each task, the
// replies the gateway refused by code (a reply cut at the stage's budget is 'truncated'), the edits
// a cap dropped, and why the single-call baseline refused each edit. These are the measurements
// the "Provisional limits" section of the README names as missing.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ResponseError } from '../../gateway/src/index.ts';
import { Example, LANGS, Principle, Source } from '../../style-refs/src/index.ts';
import { runPipelines, singleCall, VARIANTS, type EvalCase } from '../evals/pipeline.ts';
import { STYLE_MAX_EDITS } from '../src/outputs.ts';
import { stylePrompt, type PromptRefs } from '../src/prompt.ts';
import { judgeLines } from '../src/rubric.ts';
import { RewriteInput } from '../src/types.ts';
import { scriptedGateway } from './scripted-gateway.ts';

const ROOT = new URL('../../', import.meta.url);
const CV_ES = readFileSync(new URL('prose-rewriter/evals/cases/cv/es-rioplatense.md', ROOT), 'utf8');
const json = (file: string): unknown[] => JSON.parse(readFileSync(new URL(file, ROOT), 'utf8')) as unknown[];
const REFS: PromptRefs = {
  sources: json('style-refs/sources.json').map((s) => Source.parse(s)),
  principles: LANGS.flatMap((lang) => json(`style-refs/principles/${lang}.json`).map((p) => Principle.parse(p))),
  examples: LANGS.flatMap((lang) => json(`style-refs/examples/${lang}.json`).map((e) => Example.parse(e))),
};

/** Fictional mail: greeting line 0, body 1 to 4, signature 5 and 6; two LEX-01 findings in sentence 2. */
const MAIL = 'Hola Marta,\nEspero que estés bien. Quería comentarte que me apasiona potenciar sinergias. El sitio de la panadería ya carga en 1,6 s. ¿Lo vemos el jueves?\nSaludos,\nValeria';
const SINERGIAS = 'Quería comentarte que me apasiona potenciar sinergias.';
const FIXED = 'Quería contarte que el sitio está listo.';
const EXPECTED = MAIL.replace(SINERGIAS, FIXED);

const mail = (text: string): RewriteInput => ({ text, genre: 'email', lang: 'es', variety: 'rioplatense', mode: 'pulido', profile: { cvMarkdown: CV_ES } });
const CASES: EvalCase[] = [{ id: 'es-email-slop', input: mail(MAIL) }];
const usage = (input: number, output: number) => ({ usage: { input, output } });
const plan = (...sentenceIds: number[]) => ({ data: { items: sentenceIds.map((sentenceId) => ({ sentenceId, action: 'remove-formula', reason: 'set phrase', ruleId: 'LEX-01' })) } });
const edits = (...list: Array<{ sentenceId: number; before: string; after: string; principleId?: string }>) => ({ data: { edits: list.map((e) => ({ reason: 'fix', ...e })) } });
const factVerdict = (rewritten: string) => ({
  text: JSON.stringify({ lines: judgeLines(rewritten, 'es').map((l) => ({ line: l.line, support: 'no-claim', note: '' })), note: '' }),
});
const byId = (id: string) => {
  const v = VARIANTS.find((x) => x.id === id);
  if (v === undefined) throw new Error(`no variant ${id}`);
  return v;
};
/** A principle S4 may cite for MAIL, so a style reply passes its schema. */
const PRINCIPLE = stylePrompt({ input: RewriteInput.parse(mail(MAIL)), register: 'neutral', refs: REFS }).principleIds[0] ?? '';
/** `n` style edits whose quote is in no sentence: they pass the schema and code refuses each one. */
const unplaceable = (n: number) => edits(...Array.from({ length: n }, (_, i) => ({ sentenceId: 3, before: `no está ${i}`, after: 'x', principleId: PRINCIPLE })));
const NO_FAILURES = { refusal: 0, truncated: 0, context_window_exceeded: 0, invalid_output: 0, unexpected_stop_reason: 0 };

describe('a piece records each stage', () => {
  it('keeps the tokens of each task apart, with the largest output of one call', async () => {
    const scripted = scriptedGateway({
      'rewrite.plan': [{ ...plan(2), ...usage(1000, 50) }],
      'rewrite.edit': [{ ...edits({ sentenceId: 2, before: SINERGIAS, after: FIXED }), ...usage(1100, 60) }],
      'rewrite.style': [{ ...edits(), ...usage(700, 30) }],
      'rewrite.judge': [{ ...factVerdict(EXPECTED), ...usage(500, 40) }],
    });
    const [r] = await runPipelines(CASES, [byId('full')], { gateway: scripted.gateway, refs: REFS });
    scripted.assertDone();
    expect(r?.status === 'done' ? r.rewritten : r?.error).toBe(EXPECTED);
    const stage = (input: number, output: number) => ({ calls: 1, tokens: { input, output, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, maxOutput: output, failed: NO_FAILURES });
    expect(r?.usage.stages).toEqual({
      'rewrite.plan': stage(1000, 50),
      'rewrite.edit': stage(1100, 60),
      'rewrite.style': stage(700, 30),
      'rewrite.judge': stage(500, 40),
    });
    // The per-stage tokens add up to the piece's totals.
    expect(r?.usage.tokens).toMatchObject({ input: 3300, output: 180 });
    expect(r?.usage.capped).toEqual({ editsOverCap: 0, styleAtCap: 0 });
  });

  it('counts a reply cut at the stage budget, and keeps it on a failed piece', async () => {
    const scripted = scriptedGateway({});
    const cut = new ResponseError('truncated', 'The response hit max_tokens', { usageId: 'u1', requestId: null, modelResponded: 'claude-opus-5-5', stopReason: 'max_tokens', costUsd: 0.02 });
    const truncating: typeof scripted.gateway = { ...scripted.gateway, structured: () => Promise.reject(cut) };
    const [r] = await runPipelines(CASES, [byId('single-guarded')], { gateway: truncating, refs: REFS });
    expect(r?.status).toBe('failed');
    expect(r?.usage.stages?.['rewrite.edit']).toEqual({
      calls: 1,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
      maxOutput: 0,
      failed: { ...NO_FAILURES, truncated: 1 },
    });
    expect(r?.usage.costUsd).toBe(0.02);
  });

  it('counts the S3 edits past editCap(plan), which rewrite() drops before placement', async () => {
    // A plan of one item caps S3 at one edit; the reply has three, so two are dropped unseen.
    const scripted = scriptedGateway({
      'rewrite.plan': [plan(2)],
      'rewrite.edit': [edits({ sentenceId: 2, before: SINERGIAS, after: FIXED }, { sentenceId: 3, before: 'ya carga', after: 'carga' }, { sentenceId: 4, before: 'jueves', after: 'viernes' })],
      'rewrite.judge': [factVerdict(EXPECTED)],
    });
    const [r] = await runPipelines(CASES, [byId('no-style')], { gateway: scripted.gateway, refs: REFS });
    scripted.assertDone();
    expect(r?.status === 'done' ? r.rewritten : r?.error).toBe(EXPECTED);
    expect(r?.usage.capped).toEqual({ editsOverCap: 2, styleAtCap: 0 });
  });

  it('counts the S4 replies that reach STYLE_MAX_EDITS, and the ones its schema refused for more', async () => {
    expect(PRINCIPLE).not.toBe('');
    const atCap = scriptedGateway({
      'rewrite.plan': [plan(2)],
      'rewrite.edit': [edits({ sentenceId: 2, before: SINERGIAS, after: FIXED })],
      'rewrite.style': [unplaceable(STYLE_MAX_EDITS)],
      'rewrite.judge': [factVerdict(EXPECTED)],
    });
    const [a] = await runPipelines(CASES, [byId('full')], { gateway: atCap.gateway, refs: REFS });
    atCap.assertDone();
    expect(a?.usage.capped).toEqual({ editsOverCap: 0, styleAtCap: 1 });

    // One over the cap: the gateway refuses the reply, rewrite() asks once more and gets the same.
    const over = scriptedGateway({
      'rewrite.plan': [plan(2)],
      'rewrite.edit': [edits({ sentenceId: 2, before: SINERGIAS, after: FIXED })],
      'rewrite.style': [unplaceable(STYLE_MAX_EDITS + 1), unplaceable(STYLE_MAX_EDITS + 1)],
      'rewrite.judge': [factVerdict(EXPECTED)],
    });
    const [o] = await runPipelines(CASES, [byId('full')], { gateway: over.gateway, refs: REFS });
    over.assertDone();
    expect(o?.status === 'done' ? o.result.kind === 'pipeline' && o.result.status : o?.error).toBe('needs-review');
    expect(o?.usage.capped).toEqual({ editsOverCap: 0, styleAtCap: 2 });
    expect(o?.usage.stages?.['rewrite.style']?.failed).toEqual({ ...NO_FAILURES, invalid_output: 2 });
  });

  it('gives the reason the single-call baseline refused each edit, in the order the model wrote them', async () => {
    const scripted = scriptedGateway({
      'rewrite.edit': [
        edits(
          { sentenceId: 3, before: 'no está', after: 'x' },
          { sentenceId: 2, before: SINERGIAS, after: FIXED },
          { sentenceId: 4, before: '¿Lo vemos el jueves?', after: 'Lo vemos el jueves. Te llamo. Llevo el informe.' },
        ),
      ],
    });
    const result = await singleCall(mail(MAIL), { gateway: scripted.gateway, refs: REFS });
    scripted.assertDone();
    expect(result).toMatchObject({ rewritten: EXPECTED, applied: 1, refused: 2 });
    expect(result.refusals).toEqual([
      { sentenceId: 3, reason: '"no está" is not in sentence 3' },
      { sentenceId: 4, reason: 'schema: an edit stays inside its sentence' },
    ]);
  });
});
