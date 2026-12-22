// Holds the numbers the README states for the endpoint, written here as numbers and not read from
// the code: the limit on each field and on the body, US$0.50 a job and US$10 a month, and the
// 120-second deadline. Also the code each failure answers, with no text in the body or the log.
// prose-rewriter, the real gateway and SDK client against the fake API; fictional texts.

import { describe, expect, it, vi } from 'vitest';
import { judgeLines, splitSentences } from '../../../prose-rewriter/src/index.ts';
import type { Gateway } from '../../../gateway/src/index.ts';
import { createHandler } from '../server/handler.ts';
import { createRewriterModel } from '../server/model.ts';
import { loadRefs } from '../server/refs.ts';
import { answer, apiError, fakeAnthropic, type Reply } from './fake-anthropic.ts';

const refs = loadRefs();
const NOW = new Date('2026-11-16T15:00:00.000Z');
const CV = 'Curso de cerámica en el Taller Azulejo Imaginario.';
/** A WhatsApp in minimo with no finding: answered with no model call. */
const CLEAN = { text: 'Hola Marta, ya está el sitio. ¿Lo vemos el jueves?', genre: 'whatsapp', lang: 'es', mode: 'minimo', cv: CV };

const FORMULA = 'Espero que este mensaje te encuentre muy bien. ';
const TEXT = `Hola Marta,\n\n${FORMULA}Rehice el sitio de la Panadería Los Álamos.\n\nSaludos,\nValeria`;
const BODY = { text: TEXT, genre: 'email', lang: 'es', variety: 'rioplatense', cv: CV };
const sentenceId = splitSentences(TEXT, 'es').find((s) => s.text.includes(FORMULA.trim()))?.id ?? -1;
const edit = (input: number): Reply =>
  answer(JSON.stringify({ edits: [{ sentenceId, before: FORMULA.trim(), after: '', reason: 'Fórmula.', ruleId: 'LEX-01' }] }), { input, output: 100 });
const verdict: Reply = answer(JSON.stringify({ lines: judgeLines(TEXT.replace(FORMULA, ''), 'es').map((l) => ({ line: l.line, support: 'no-claim', note: '' })), note: '' }));

const post = (body: unknown, raw?: string): Request =>
  new Request('http://rewriter.test/api/rewrite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body) });

function setup(replies: readonly Reply[]) {
  const api = fakeAnthropic(replies);
  // No caps option: the deploy's own.
  const { gateway } = createRewriterModel({ apiKey: 'sk-fake', fetch: api.fetch, clock: { now: () => NOW, monotonicMs: () => 0 }, log: () => undefined });
  const logged: unknown[] = [];
  return { api, logged, handler: createHandler({ gateway, refs, log: (event, data) => logged.push({ event, data }) }) };
}

const result = async (response: Response): Promise<[number, unknown]> => [response.status, ((await response.json()) as { error?: string }).error ?? 'ok'];

describe('the limits on each field', () => {
  const of = (n: number) => 'a'.repeat(n);
  const cases: Array<[string, number, (n: number) => object]> = [
    ['text', 6000, (n) => ({ ...CLEAN, text: CLEAN.text.padEnd(n) })],
    ['CV', 20_000, (n) => ({ ...CLEAN, cv: of(n) })],
    ['earlier message', 6000, (n) => ({ ...CLEAN, recipient: { previousMessage: of(n) } })],
    ['recipient name', 200, (n) => ({ ...CLEAN, recipient: { name: of(n) } })],
    ['phrase to keep', 300, (n) => ({ ...CLEAN, keep: [of(n)] })],
    ['list of phrases to keep', 10, (n) => ({ ...CLEAN, keep: Array.from({ length: n }, (_, i) => `frase ${i}`) })],
  ];

  it.each(cases)('the %s is taken at %i and refused one past it', async (_name, limit, body) => {
    const { handler, api } = setup([]);
    expect((await handler(post(body(limit)))).status).toBe(200);
    expect(await result(await handler(post(body(limit + 1))))).toEqual([400, 'bad_request']);
    expect(api.requests).toHaveLength(0);
  });

  it('the body is taken at 128 KiB and refused one byte past it', async () => {
    const { handler } = setup([]);
    const raw = JSON.stringify(CLEAN);
    const padded = (bytes: number) => raw + ' '.repeat(bytes - Buffer.byteLength(raw));
    expect((await handler(post(null, padded(128 * 1024)))).status).toBe(200);
    expect(await result(await handler(post(null, padded(128 * 1024 + 1))))).toEqual([413, 'too_large']);
  });
});

describe('the spending caps with no option set', () => {
  it('stops one rewrite past US$0.50 before its next call, and lets the next rewrite start', async () => {
    // 75,000 input tokens at US$8 per million, the edit model's price: US$0.60.
    const { handler, api } = setup([edit(75_000), edit(3000), verdict]);
    expect(await result(await handler(post(BODY)))).toEqual([503, 'cap_reached']);
    expect(api.requests).toHaveLength(1);
    expect((await handler(post(BODY))).status).toBe(200);
  });

  it('stops every rewrite once the month passes US$10', async () => {
    // 325,000 input tokens: US$2.60 a job. Each one ends at its own cap after one call, and the
    // fifth finds US$10.40 spent.
    const { handler, api } = setup(Array.from({ length: 5 }, () => edit(325_000)));
    for (let i = 0; i < 5; i += 1) expect(await result(await handler(post(BODY)))).toEqual([503, 'cap_reached']);
    expect(api.requests).toHaveLength(4);
  });
});

describe('the deadline', () => {
  it('is 120 seconds per call', async () => {
    // An API that never answers: the fetch ends only when its signal aborts it.
    const fetch = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const { gateway } = createRewriterModel({ apiKey: 'sk-fake', fetch, log: () => undefined });
    const handler = createHandler({ gateway, refs });
    vi.useFakeTimers();
    try {
      let status: number | null = null;
      const pending = handler(post(BODY)).then((response) => (status = response.status));
      await vi.advanceTimersByTimeAsync(119_000);
      expect(status).toBeNull();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(status).toBeGreaterThanOrEqual(500);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('error results', () => {
  for (const [status, type] of [[429, 'rate_limit_error'], [500, 'api_error']] as const) {
    it(`answers model_unavailable to a retryable ${status}`, async () => {
      const { handler } = setup([apiError(status, type, { 'retry-after': '0' })]);
      expect(await result(await handler(post(BODY)))).toEqual([503, 'model_unavailable']);
    }, 20_000);
  }

  it('answers model_unusable to a refusal, and logs a code only', async () => {
    const refusal: Reply = () =>
      new Response(
        JSON.stringify({ id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: 'refusal', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } }),
        { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_fake' } },
      );
    const { handler, logged } = setup([refusal, refusal, refusal, refusal]);
    expect(await result(await handler(post(BODY)))).toEqual([502, 'model_unusable']);
    expect(logged).toEqual([{ event: 'rewrite_failed', data: { code: 'refusal' } }]);
  });

  it('answers server_error to anything else, without its message in the body or the log', async () => {
    const boom = async (): Promise<never> => Promise.reject(new Error(`store down while reading ${CV}`));
    const gateway = { text: boom, structured: boom, structuredStream: boom } as unknown as Gateway;
    const logged: unknown[] = [];
    const handler = createHandler({ gateway, refs, log: (event, data) => logged.push({ event, data }) });
    const response = await handler(post(BODY));
    const text = await response.text();
    expect([response.status, JSON.parse(text)]).toEqual([500, { error: 'server_error' }]);
    expect(logged).toEqual([{ event: 'rewrite_failed', data: { code: 'unexpected' } }]);
    expect(text + JSON.stringify(logged)).not.toContain('Azulejo');
  });
});

describe('the text sent back', () => {
  it('is the text as the rewriter read it, in NFC, which the spans point into', async () => {
    const { handler } = setup([]);
    const typed = CLEAN.text.normalize('NFD');
    expect(typed).not.toBe(CLEAN.text);
    const reply = (await (await handler(post({ ...CLEAN, text: typed }))).json()) as { original: string };
    expect(reply.original).toBe(CLEAN.text);
  });
});
