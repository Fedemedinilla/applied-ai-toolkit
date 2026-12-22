// What the eval harness promises about money and about its verdict: a ledger it cannot trust or a
// lock just taken stops the spending, bad usage is refused before a gateway exists, the per-job cap
// holds each piece, one new level 1 finding fails the hard rubric, and a failed baseline does not
// lose a paid run. Offline, over fictional data; every ledger lives in a temp folder.
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCases } from '../evals/cases.ts';
import { judgePieces } from '../evals/judges.ts';
import { runPipelines, singleCall, VARIANTS, type PieceRecord } from '../evals/pipeline.ts';
import { scoreCase } from '../evals/rubrics.ts';
import { EVAL_EXIT, runEvalCli, type EvalCliDeps } from '../evals/run.ts';
import { LEDGER_FORMAT, openLedger, type Clock } from '../evals/spend.ts';
import { loadRefs } from '../src/cli.ts';
import { RewriteInput } from '../src/types.ts';
import { NOW, scriptedGateway } from './scripted-gateway.ts';

const ROOT = new URL('../../', import.meta.url);
const REFS = loadRefs(ROOT);
const CASES = loadCases(ROOT);
const fixed: Clock = { now: () => NOW };

const tempLedger = (): string => join(mkdtempSync(join(tmpdir(), 'eval-budget-')), 'eval-spend.json');
const ledgerAt = (path: string) => openLedger({ path, monthlyCapUsd: 20, clock: fixed });

describe('a ledger that cannot be trusted stops the runs and is left as it is', () => {
  const month = (entry: object, format: string = LEDGER_FORMAT): string => JSON.stringify({ format, months: { '2026-11': { settledMicros: 0, calls: 0, open: {}, ...entry } } });

  it.each([
    ['a settled amount below zero', month({ settledMicros: -50_000_000 })],
    ['a settled amount written as text', month({ settledMicros: '0' })],
    ['an open reservation below zero', month({ open: { a: { micros: -50_000_000, at: NOW.toISOString() } } })],
    ['another format version', month({}, 'prose-rewriter-eval-spend@2')],
  ])('%s', (_what, raw) => {
    const path = tempLedger();
    writeFileSync(path, raw);
    expect(() => ledgerAt(path).month()).toThrow(/not readable/);
    expect(() => ledgerAt(path).reserve(1)).toThrow(/not readable/);
    expect(readFileSync(path, 'utf8')).toBe(raw);
  });

  it('a file that is there and cannot be read is not an empty month', () => {
    const path = tempLedger();
    // A link to itself: reading it fails with ELOOP, not ENOENT, for root too.
    symlinkSync(path, path);
    expect(() => ledgerAt(path).month()).toThrow(/ELOOP/);
    expect(() => ledgerAt(path).reserve(1)).toThrow(/ELOOP/);
  });

  it('a cost below zero is not settled: it would give the month money back', () => {
    const ledger = ledgerAt(tempLedger());
    const reservation = ledger.reserve(1);
    expect(() => ledger.settle(reservation, -5)).toThrow(/from 0 up/);
    expect(ledger.month()).toMatchObject({ spentUsd: 1, openUsd: 1, calls: 0 });
  });

  // A run creates its lock and then writes its PID: between the two, the lock is new and names nobody.
  it('a lock just taken is not taken over, even before it names its process', () => {
    const path = tempLedger();
    writeFileSync(`${path}.lock`, '');
    expect(() => ledgerAt(path).reserve(1)).toThrow(/locked by another run/);
    expect(readFileSync(`${path}.lock`, 'utf8')).toBe('');
  }, 20_000);
});

describe('the eval CLI refuses before it can spend', () => {
  const OUT = join(mkdtempSync(join(tmpdir(), 'eval-out-')), 'run');
  const spanish = CASES.find((c) => c.input.lang === 'es')?.id ?? '';
  it.each([
    ['an empty ANTHROPIC_API_KEY', '', ['--live', '--limit', '1', '--out', OUT], EVAL_EXIT.failed, /ANTHROPIC_API_KEY is not set/],
    ['--live without --out', 'sk-fictional', ['--live', '--limit', '1'], EVAL_EXIT.usage, /--live needs --out/],
    ['--max-usd 0', 'sk-fictional', ['--live', '--limit', '1', '--out', OUT, '--max-usd', '0'], EVAL_EXIT.usage, /--max-usd needs a positive number/],
    ['filters that leave no case', 'sk-fictional', ['--live', '--out', OUT, '--cases', `${spanish},en`], EVAL_EXIT.usage, /leave no case to run/],
  ])('%s', async (_what, apiKey, argv, code, message) => {
    let err = '';
    const deps: EvalCliDeps = {
      apiKey,
      stdout: () => undefined,
      stderr: (t) => (err += t),
      clock: fixed,
      home: mkdtempSync(join(tmpdir(), 'eval-home-')),
      cases: () => CASES,
      refs: () => REFS,
      gateway: () => {
        throw new Error('the live gateway must not be built');
      },
    };
    expect(await runEvalCli(argv, deps)).toBe(code);
    expect(err).toMatch(message);
  });
});

const CV = readFileSync(new URL('prose-rewriter/evals/cases/cv/es-rioplatense.md', ROOT), 'utf8');
const SLOP = 'Quería comentarte que me apasiona potenciar sinergias.';
const CHAT = `Hola Marta, espero que estés bien. ${SLOP} El sitio de la panadería ya carga en 1,6 s. ¿Lo vemos el jueves?`;
const chat = (extra: Partial<RewriteInput> = {}): RewriteInput => ({ text: CHAT, genre: 'whatsapp', lang: 'es', variety: 'rioplatense', mode: 'minimo', profile: { cvMarkdown: CV }, ...extra });
const fix = { data: { edits: [{ sentenceId: 1, before: SLOP, after: 'Quería contarte que el sitio está listo.', reason: 'fix the set phrase' }] } };

describe('the pieces of a run', () => {
  it('each piece is a job of its own: the per-job cap stops one that passes it, and not the next piece', async () => {
    // US$0.60 of claude-fable-5-2 per edit, over the US$0.50 a job may spend.
    const costly = { ...fix, usage: { output: 15_000 } };
    const scripted = scriptedGateway({ 'rewrite.edit': [costly, costly], 'rewrite.judge': [{ text: 'never sent' }] });
    const records: PieceRecord[] = [];
    const cases = [{ id: 'one-call', input: chat() }, { id: 'edit-and-judge', input: chat({ mode: 'pulido' }) }];
    const run = runPipelines(cases, VARIANTS.filter((v) => v.id === 'single-guarded'), { gateway: scripted.gateway, refs: REFS, record: (r) => void records.push(r) });
    await expect(run).rejects.toMatchObject({ name: 'CapError', code: 'cap_per_job' });
    expect(records.map((r) => [r.case, r.status])).toEqual([['one-call', 'done'], ['edit-and-judge', 'failed']]);
    expect(scripted.calls.map((c) => [c.task, c.sent !== null])).toEqual([['rewrite.edit', true], ['rewrite.edit', true], ['rewrite.judge', false]]);
  });

  it('the single-call baseline leaves a keep phrase as written, like the variants it is compared with', async () => {
    const scripted = scriptedGateway({ 'rewrite.edit': [fix] });
    const result = await singleCall(chat({ keep: ['potenciar sinergias'] }), { gateway: scripted.gateway, refs: REFS });
    expect(result).toMatchObject({ rewritten: CHAT, applied: 0, refused: 1 });
  });
});

describe('the verdict on the pieces', () => {
  it('one new level 1 finding is enough to fail lint-delta', () => {
    const good = CASES.find((c) => c.kind === 'good' && c.input.lang === 'es');
    if (good === undefined) throw new Error('no good case in Spanish');
    const delta = (output: string) => scoreCase(good, output).find((s) => s.rubric === 'lint-delta');
    expect(delta(good.input.text)).toMatchObject({ pass: true });
    expect(delta(`${good.input.text}\nMe apasiona potenciar.`)).toMatchObject({ pass: false, verdict: { newLevelOne: ['LEX-01'] } });
  });

  it('a failed baseline piece makes a failed comparison with no call, and the judging goes on', async () => {
    const input = RewriteInput.parse(chat());
    const usage = { calls: 0, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, extraRound: false };
    const base = { case: 'a', genre: input.genre, lang: input.lang, mode: 'minimo' as const, usage };
    const pieces = [
      { ...base, variant: 'single-guarded', status: 'done', rewritten: 'Hola Marta, el sitio está listo.' },
      { ...base, variant: 'single-call', status: 'failed', error: 'ResponseError: fictional' },
    ] as PieceRecord[];
    const scripted = scriptedGateway({});
    const records = await judgePieces([{ id: 'a', input }], pieces, { gateway: scripted.gateway, now: NOW, rubrics: ['pairwise-baseline'] });
    expect(records.map((r) => [r.variant, r.status, r.detail])).toEqual([['single-guarded', 'failed', 'the baseline piece failed']]);
    expect(scripted.calls).toHaveLength(0);
  });
});
