/**
 * LLM06:2026 Unbounded Consumption. The caps hold only while a call that may have cost money counts
 * at no less than it can have cost. The README counts a cut call at its worst case, at the price of
 * the model that `message_start` named, and says the input estimate never undercounts text.
 * SECURITY.md puts in scope "a call that the gateway reports as not billed when it was". Each test
 * here is a call that ends without its final usage, or an estimate, that counted at less.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { countAttachments, estimateInputTokens } from '../src/cost.ts';
import { isConnectFailure } from '../src/errors.ts';
import { createGateway, type GatewayRequest } from '../src/gateway.ts';
import { otelAttributes, type CallSpan } from '../src/observe.ts';
import { fakeApi, fakeMessage, fakeUsage, fallbackBlock, hangs, REQUEST_ID, sseResponse, sseThatKeepsGoing, textBlock, type Responder } from './helpers/fake-claude.ts';
import { fakeDeps, GLOBAL_CAPS, setup, USER } from './helpers/fake-stores.ts';

const REQUEST = {
  task: 'draft',
  userId: USER,
  promptVersion: 'draft@1',
  maxTokens: 16_000,
  system: ['Instructions'],
  messages: [{ role: 'user', content: 'Fictional request' }],
} satisfies GatewayRequest;

const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The SDK renames its message snapshot to the fallback model when the `fallback` block arrives, so
 * the snapshot no longer says which model message_start named. The user of the application holds
 * both halves of this: a prompt the first model declines midway, and the moment they close the
 * connection.
 */
describe('a stream cut after a fallback started midway', () => {
  /** Fable 5.1 reads 200,000 tokens and writes, declines, and Sonnet 5.5 goes on. */
  const fellBackMidway = fakeMessage({
    model: 'claude-fable-5-1',
    content: [textBlock('first model'), fallbackBlock('claude-fable-5-1', 'claude-sonnet-5-5', 'cyber'), textBlock('second model')],
    usage: fakeUsage({ input_tokens: 200_000, output_tokens: 900 }),
  });
  const upToTheSecondModel = 9;
  /** What the first attempt alone can cost, at the fixture prices of Fable 5.1: 200,000 x 10 + 16,000 x 50 per million. */
  const firstAttemptUsd = 2.8;

  /** The user closes the connection as soon as the second model writes. */
  async function cutAfterTheFallback(gateway: Pick<ReturnType<typeof setup>['gateway'], 'text'>): Promise<unknown> {
    const controller = new AbortController();
    const onText = (delta: string) => {
      if ('second model'.startsWith(delta)) controller.abort();
    };
    return settle(gateway.text({ ...REQUEST, signal: controller.signal, onText }));
  }

  it('counts at no less than the worst case of the attempt message_start named', async () => {
    const { gateway, harness } = setup([sseThatKeepsGoing(fellBackMidway, upToTheSecondModel)]);
    expect(await cutAfterTheFallback(gateway)).toMatchObject({ code: 'cancelled' });
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null, inputTokens: 200_000 });

    const totals = await harness.stores.usage.totalsForCaps({ dayStart: new Date(0), monthStart: new Date(0), userId: USER, jobId: null });
    expect((totals as { userDayBoundUsd: number }).userDayBoundUsd).toBeGreaterThanOrEqual(firstAttemptUsd);
  });

  it('repeated, lets out no more calls than the daily cap holds at that worst case', async () => {
    const { gateway, requests } = setup(Array.from({ length: 30 }, () => sseThatKeepsGoing(fellBackMidway, upToTheSecondModel)));
    let last: unknown = null;
    for (let i = 0; i < 30 && (last as { code?: string } | null)?.code !== 'cap_daily_user'; i += 1) last = await cutAfterTheFallback(gateway);
    expect(last).toMatchObject({ code: 'cap_daily_user' });
    expect(requests.length).toBeLessThanOrEqual(Math.ceil(GLOBAL_CAPS.dailyPerUserUsd / firstAttemptUsd));
  });

  it('its span still reports the input that message_start measured', async () => {
    const api = fakeApi([sseThatKeepsGoing(fellBackMidway, upToTheSecondModel)]);
    const spans: CallSpan[] = [];
    await cutAfterTheFallback(createGateway({ ...fakeDeps(api.client).deps, observer: { onCall: (span) => void spans.push(span) } }));
    expect(spans.map((span) => otelAttributes(span)['gen_ai.usage.input_tokens'])).toEqual([200_000]);
  });
});

/** The API answered 200 and the stream opened, so the request arrived and may be billed. */
describe('a 200 stream whose first event the SDK cannot read', () => {
  const opensWith =
    (body: string): Responder =>
    () =>
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': REQUEST_ID } });

  it.each([
    ['a keepalive event of a proxy, which is not JSON', 'event: keepalive\ndata: ok\n\n'],
    ['a message_start cut short', 'event: message_start\ndata: {"type":"message_start","mess\n\n'],
  ])('%s: recorded as incomplete at its worst case, not as unbilled', async (_name, body) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { gateway, harness } = setup([opensWith(body)]);
    const error = await settle(gateway.text(REQUEST));
    expect(error).toMatchObject({ name: 'ApiError' });
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null, maxTokens: REQUEST.maxTokens });
    // ApiError.usageId is null only when nothing can have been spent.
    expect(error).toMatchObject({ usageId: harness.calls[0]?.id });
  });
});

/**
 * Linux reports a lost route on an open socket too, as `read EHOSTUNREACH`, when it gives up
 * resending data nobody acknowledged. The request was written by then, so the code alone does not
 * prove that the connection never opened.
 */
describe('a route lost on an open connection', () => {
  const drop = (code: string, syscall: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(`${syscall} ${code}`), { code, syscall }) });

  it.each(['EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'ECONNREFUSED'])('%s counts as not opened on connect, and not on read or write', (code) => {
    expect(isConnectFailure(drop(code, 'connect'))).toBe(true);
    expect(isConnectFailure(drop(code, 'read'))).toBe(false);
    expect(isConnectFailure(drop(code, 'write'))).toBe(false);
  });

  it('the call is recorded as incomplete at its worst case, not as unbilled', async () => {
    const { gateway, harness } = setup([() => Promise.reject(drop('EHOSTUNREACH', 'read'))]);
    expect(await settle(gateway.text(REQUEST))).toMatchObject({ code: 'connection' });
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null });
  });

  it('a DNS failure of a custom resolver, whose syscall is neither, still counts as not opened', () => {
    expect(isConnectFailure(drop('ENOTFOUND', 'queryA'))).toBe(true);
  });
});

/**
 * Attachments are left out of the estimate against an attachmentTokenBound the caller must give,
 * and countAttachments recognises one only under `source`. The input of a replayed tool_use block
 * is free-form JSON, so the same label there is text. An application that takes the message
 * history from its client hands that field to the user.
 */
describe('text in an object labelled base64 that is not an attachment', () => {
  const text = 'word '.repeat(80_000);
  const messages = [
    { role: 'user', content: 'Fictional question' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { type: 'base64', data: text } }] },
    { role: 'user', content: 'Go on' },
  ] satisfies GatewayRequest['messages'];

  it('weighs its bytes in the input estimate', () => {
    expect(countAttachments(messages)).toBe(0);
    expect(estimateInputTokens({ messages })).toBeGreaterThanOrEqual(text.length);
  });

  it('counts in the row of a call cut before message_start', async () => {
    const controller = new AbortController();
    const cutOnArrival: Responder = (request) => {
      const answer = hangs(request);
      controller.abort();
      return answer;
    };
    const { gateway, harness } = setup([cutOnArrival]);
    expect(await settle(gateway.text({ ...REQUEST, messages, signal: controller.signal }))).toMatchObject({ code: 'cancelled' });
    expect(harness.calls[0]?.estimatedInputTokens).toBeGreaterThanOrEqual(text.length);
  });
});

/**
 * The SDK does not parse an `error` event as strictly as the others: whatever its data, it throws
 * an APIError without a status. Only an error type of the API says that the API gave the request up.
 */
describe('a 200 stream whose first event is an error', () => {
  const opensWithError =
    (data: string): Responder =>
    () =>
      new Response(`event: error\ndata: ${data}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': REQUEST_ID } });

  it.each([
    ['text that is not JSON', 'upstream closed'],
    ['JSON with no error type', '{"error":"upstream closed"}'],
    ['an error type that is not one of the API', '{"error":{"type":"relay_error","message":"upstream closed"}}'],
  ])('%s: recorded as incomplete at its worst case, not as unbilled', async (_name, data) => {
    const { gateway, harness } = setup([opensWithError(data)]);
    const error = await settle(gateway.text(REQUEST));
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null, maxTokens: REQUEST.maxTokens, requestId: REQUEST_ID });
    expect(error).toMatchObject({ name: 'ApiError', code: 'api_error', usageId: harness.calls[0]?.id });
  });

  it('an error the API names, before any message, is still not billed', async () => {
    const { gateway, harness } = setup([() => sseResponse(fakeMessage(), { errorAfter: { events: 0, type: 'overloaded_error' } })]);
    expect(await settle(gateway.text(REQUEST))).toMatchObject({ code: 'overloaded', usageId: null });
    expect(harness.calls[0]).toMatchObject({ incomplete: false, costUsd: 0 });
  });
});

/**
 * The SDK returns a body that is not labelled JSON as a string, and any JSON as if it were a
 * message. Neither has usage to record, so the call has to end as one that may have been billed.
 */
describe('a 200 that holds no message', () => {
  const request = { ...REQUEST, maxTokens: 1_000 } satisfies GatewayRequest;
  const answers =
    (body: string, contentType: string): Responder =>
    () =>
      new Response(body, { status: 200, headers: { 'content-type': contentType, 'request-id': REQUEST_ID } });

  it.each([
    ['the HTML page of a proxy', '<html>Fictional gateway page</html>', 'text/html'],
    ['a JSON null', 'null', 'application/json'],
    ['a JSON string', '"upstream closed"', 'application/json'],
    ['an object with no usage', '{"content":[],"model":"claude-sonnet-5-5"}', 'application/json'],
    ['an object with no content', JSON.stringify({ model: 'claude-sonnet-5-5', usage: fakeUsage() }), 'application/json'],
  ])('%s: an ApiError, and an incomplete row at its worst case', async (_name, body, contentType) => {
    const { gateway, harness } = setup([answers(body, contentType)]);
    const error = await settle(gateway.structured(z.string(), request));
    expect(error).toMatchObject({ name: 'ApiError', code: 'sdk_error', usageId: harness.calls[0]?.id });
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null, maxTokens: request.maxTokens, requestId: REQUEST_ID });
  });

  it('a stream whose message has no usage ends the same way', async () => {
    const events = [
      { type: 'message_start', message: { ...fakeMessage(), content: [], usage: undefined } },
      { type: 'message_stop' },
    ];
    const { gateway, harness } = setup([answers(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), 'text/event-stream')]);
    const error = await settle(gateway.text(request));
    expect(error).toMatchObject({ name: 'ApiError', code: 'sdk_error', usageId: harness.calls[0]?.id });
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null });
  });
});

/**
 * The input of a tool_use block can imitate a whole attachment, `source` included. It is still
 * text, also in a request that carries a real image and gives a bound for that image alone.
 */
describe('text in a tool_use input that imitates an attachment', () => {
  const text = 'word '.repeat(80_000);
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(4_000) } } as const;
  const messagesWith = (input: unknown) =>
    [
      { role: 'user', content: [image, { type: 'text', text: 'Fictional question' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup', input }] },
      { role: 'user', content: 'Go on' },
    ] satisfies GatewayRequest['messages'];
  const disguises: ReadonlyArray<[string, unknown]> = [
    ['a source', { source: { type: 'base64', data: text } }],
    ['an image block', { type: 'image', source: { type: 'base64', media_type: 'image/png', data: text } }],
    ['an image block deeper down', { rows: [{ content: [{ type: 'image', source: { type: 'base64', data: text } }] }] }],
  ];

  it.each(disguises)('%s: weighs its bytes and is not counted as an attachment', (_name, input) => {
    expect(countAttachments(messagesWith(input))).toBe(1);
    expect(estimateInputTokens({ messages: messagesWith(input) })).toBeGreaterThanOrEqual(text.length);
  });

  it('counts in the row of a call cut before message_start, on top of the bound of the image', async () => {
    const controller = new AbortController();
    const cutOnArrival: Responder = (seen) => {
      const answer = hangs(seen);
      controller.abort();
      return answer;
    };
    const { gateway, harness } = setup([cutOnArrival]);
    const messages = messagesWith({ source: { type: 'base64', data: text } });
    expect(await settle(gateway.text({ ...REQUEST, messages, attachmentTokenBound: 1_600, signal: controller.signal }))).toMatchObject({ code: 'cancelled' });
    expect(harness.calls[0]?.estimatedInputTokens).toBeGreaterThanOrEqual(text.length + 1_600);
  });

  it('the data of the real image stays out of the estimate', () => {
    expect(estimateInputTokens({ messages: messagesWith({ id: 1 }) })).toBeLessThan(image.source.data.length);
  });
});
