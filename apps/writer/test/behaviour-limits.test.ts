// Holds the numbers the README states for the endpoint, written here as numbers and not read from
// the code: the history limits, the call settings, the US$5 month in Buenos Aires time and the
// 60-second deadline. Also that a retryable error is model_unavailable and no log line has the brief.
// The real gateway and SDK client against the fake API; fictional briefs.

import { describe, expect, it, vi } from 'vitest';
import { createHandler } from '../server/handler.ts';
import { createWriterModel } from '../server/model.ts';
import { apiError, fakeAnthropic, streamed, type Reply } from './fake-anthropic.ts';
import { realConfig } from './raw-config.ts';

const config = realConfig();
const BRIEF = 'Reunión de familias el jueves 12 de noviembre para presentar la huerta zanahoria-42.';
const TITLES = '[[TITULOS]]\nA: Uno\nB: Dos\n[[/TITULOS]]';
const turns = (...contents: string[]) => contents.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content }));
const body = (messages = turns(BRIEF)) => JSON.stringify({ role: 'docente', category: 'reunion-familias', messages });
const post = (payload = body()): Request => new Request('http://writer.test/api/draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload });

function setup(replies: readonly Reply[], at = '2026-11-04T13:30:00Z') {
  let now = new Date(at);
  const api = fakeAnthropic(replies);
  // No monthlyCapUsd: the deploy's own default.
  const { gateway } = createWriterModel({ apiKey: 'sk-fake', fetch: api.fetch, clock: { now: () => now, monotonicMs: () => 0 }, log: () => undefined });
  const logged: unknown[] = [];
  const handler = createHandler({ config, gateway, now: () => now, log: (event, data) => logged.push({ event, data }) });
  return { handler, api, logged, set: (iso: string) => (now = new Date(iso)) };
}

const errorOf = async (response: Response): Promise<[number, unknown]> => [response.status, ((await response.json()) as { error?: string }).error];
/** A canonical draft turn of exactly `length` characters. */
const draftOf = (length: number): string => `[[COMUNICADO]]\n${'x'.repeat(length - '[[COMUNICADO]]\n\n[[/COMUNICADO]]'.length)}\n[[/COMUNICADO]]`;

describe('history limits', () => {
  it('takes an assistant turn of 8,000 characters and refuses 8,001', async () => {
    const { handler } = setup([streamed(draftOf(100))]);
    expect((await handler(post(body(turns(BRIEF, draftOf(8000), 'Más breve.'))))).status).toBe(200);
    expect(await errorOf(await handler(post(body(turns(BRIEF, draftOf(8001), 'Más breve.')))))).toEqual([400, 'bad_request']);
  });

  it('takes 20,000 characters in total and refuses 20,001', async () => {
    const { handler } = setup([streamed(draftOf(100))]);
    const history = (last: number) => turns('u'.repeat(4000), draftOf(8000), 'v'.repeat(4000), draftOf(3000), 'w'.repeat(last));
    expect((await handler(post(body(history(1000))))).status).toBe(200);
    expect(await errorOf(await handler(post(body(history(1001)))))).toEqual([400, 'history_too_long']);
  });

  it('answers model_unusable to a plain reply too long to send back', async () => {
    const { handler } = setup([streamed('y'.repeat(8001))]);
    expect(await errorOf(await handler(post()))).toEqual([502, 'model_unusable']);
  });
});

describe('the call and its cap', () => {
  it('asks for max_tokens 4,000 at medium effort', async () => {
    const { handler, api } = setup([streamed(TITLES)]);
    expect((await handler(post())).status).toBe(200);
    expect(api.requests[0]?.body['max_tokens']).toBe(4000);
    expect(api.requests[0]?.body['output_config']).toEqual({ effort: 'medium' });
  });

  it('caps a month at US$5, and the month is the one in Buenos Aires', async () => {
    // 1,400,000 input tokens at US$2 per million: US$2.80 a call. The second one still fits.
    const costly = streamed(TITLES, { usage: { input_tokens: 1_400_000, output_tokens: 10 } });
    const s = setup([costly, costly, streamed(TITLES)], '2026-11-20T15:00:00Z');
    expect((await s.handler(post())).status).toBe(200);
    expect((await s.handler(post())).status).toBe(200);
    // 22:00 on 30 November in Buenos Aires, already December in UTC.
    s.set('2026-12-01T01:00:00Z');
    expect(await errorOf(await s.handler(post()))).toEqual([503, 'cap_reached']);
    expect(s.api.requests).toHaveLength(2);
    s.set('2026-12-01T03:00:00Z');
    expect((await s.handler(post())).status).toBe(200);
  });

  it('gives the whole call 60 seconds', async () => {
    // An API that never answers: the fetch ends only when its signal aborts it.
    const fetch = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const { gateway } = createWriterModel({ apiKey: 'sk-fake', fetch, log: () => undefined });
    const handler = createHandler({ config, gateway, now: () => new Date('2026-11-04T13:30:00Z') });
    vi.useFakeTimers();
    try {
      let status: number | null = null;
      const pending = handler(post()).then((response) => (status = response.status));
      await vi.advanceTimersByTimeAsync(59_000);
      expect(status).toBeNull();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(status).toBeGreaterThanOrEqual(500);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('errors', () => {
  for (const [status, type] of [[429, 'rate_limit_error'], [500, 'api_error']] as const) {
    it(`answers model_unavailable to a retryable ${status}`, async () => {
      const { handler } = setup([apiError(status, type, { 'retry-after': '0' })]);
      expect(await errorOf(await handler(post()))).toEqual([503, 'model_unavailable']);
    }, 20_000);
  }

  it('keeps the brief out of the log, also when the upstream error repeats it', async () => {
    const echo = (status: number, type: string): Reply => () =>
      new Response(JSON.stringify({ type: 'error', error: { type, message: `rejected: ${BRIEF}` } }), { status, headers: { 'content-type': 'application/json', 'retry-after': '0' } });
    const { handler, logged } = setup([
      echo(400, 'invalid_request_error'),
      echo(529, 'overloaded_error'),
      streamed(BRIEF, { stopReason: 'max_tokens' }),
      streamed('', { stopReason: 'refusal' }),
      streamed(BRIEF, { cutAfter: 3 }),
    ]);
    for (let i = 0; i < 5; i += 1) expect((await handler(post())).status).toBeGreaterThanOrEqual(500);
    expect(logged).toHaveLength(5);
    expect(JSON.stringify(logged)).not.toContain('zanahoria');
  });
});
