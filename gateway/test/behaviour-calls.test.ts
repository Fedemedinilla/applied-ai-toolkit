/**
 * What a caller of the gateway is promised: a stable code for an HTTP error whose type the API did
 * not name, no charge for one it did send, the request limits at their exact value, refusals
 * before anything is read or sent, and what a span reports. Every id, price and text is a fixture.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGateway, createModelRegistry, GatewayError, otelAttributes, toApiJsonSchema, type CallSpan, type GatewayRequest } from '../src/index.ts';
import { errorResponse, fakeApi, fakeMessage, fakeUsage, jsonResponse, textBlock, type Responder } from './helpers/fake-claude.ts';
import { fakeDeps, NOW, setup, TASKS, USER } from './helpers/fake-stores.ts';

const Verdict = z.object({ ok: z.boolean() });
const REQUEST = { task: 'triage', userId: USER, promptVersion: 'triage@1', maxTokens: 1000, system: ['Triage the ticket'], messages: [{ role: 'user', content: 'Fictional ticket' }] } satisfies GatewayRequest;
const answer = () => jsonResponse(fakeMessage({ content: [textBlock('{"ok":true}')], usage: fakeUsage({ input_tokens: 10, output_tokens: 5 }) }));

/** An error page from a proxy or a load balancer: a status, and no body of the API. */
const page =
  (status: number): Responder =>
  () =>
    new Response('<html><body>Fictional proxy</body></html>', { status, headers: { 'content-type': 'text/html' } });

async function failure(promise: Promise<unknown>): Promise<GatewayError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GatewayError) return error;
    throw error;
  }
  throw new Error('The call did not fail');
}

describe('an HTTP error without the body of the API', () => {
  it.each([
    [400, 'bad_request', false],
    [401, 'authentication', false],
    [403, 'permission_denied', false],
    [404, 'not_found', false],
    [409, 'conflict', true],
    [422, 'bad_request', false],
    [429, 'rate_limited', true],
    [500, 'server_error', true],
    [503, 'server_error', true],
    [529, 'overloaded', true],
  ] as const)('HTTP %i is still %s, and says whether to retry', async (status, code, retryable) => {
    const { gateway } = setup([page(status)]);
    expect(await failure(gateway.structured(Verdict, REQUEST))).toMatchObject({ code, status, retryable });
  });
});

describe('an HTTP error of the API with no code of its own', () => {
  it.each([405, 408, 418])('HTTP %i is not billed, like any other HTTP error', async (status) => {
    const { gateway, harness } = setup([() => errorResponse(status, 'fictional_error')]);
    expect(await failure(gateway.structured(Verdict, REQUEST))).toMatchObject({ code: 'api_error', status, usageId: null });
    expect(harness.calls).toMatchObject([{ costUsd: 0, incomplete: false, outputTokens: 0 }]);
    expect(harness.openReservations).toEqual([]);
  });
});

describe('request limits, at their exact value and one past it', () => {
  const models = createModelRegistry([
    {
      id: 'claude-small-1',
      maxOutputTokens: 1000,
      price: { validFrom: '2026-10-01T00:00:00Z', input: 1, output: 5, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2, source: 'test fixture' },
      surface: {
        thinking: 'off_by_default',
        samplingParams: 'rejected',
        forcedToolChoice: 'accepted',
        assistantPrefill: 'rejected',
        efforts: ['low'],
        serverFallback: 'none',
        structuredOutputs: true,
      },
    },
  ]);
  const small = { ...REQUEST, config: { model: 'claude-small-1' as const, effort: 'low' as const } };

  function smallGateway() {
    const api = fakeApi([answer]);
    const { deps, harness } = fakeDeps(api.client);
    return { ...api, harness, gateway: createGateway({ ...deps, models }) };
  }

  it('max_tokens equal to what the model can write is sent', async () => {
    const { gateway, requests } = smallGateway();
    await expect(gateway.structured(Verdict, { ...small, maxTokens: 1000 })).resolves.toMatchObject({ data: { ok: true } });
    expect(requests.map((r) => r.body['max_tokens'])).toEqual([1000]);
  });

  it('one token more is refused before any call', async () => {
    const { gateway, requests, harness } = smallGateway();
    expect(await failure(gateway.structured(Verdict, { ...small, maxTokens: 1001 }))).toMatchObject({ code: 'invalid_request' });
    expect(requests).toHaveLength(0);
    expect(harness.ledger).toEqual([]);
  });

  it('a timeout of the request can be the setTimeout limit itself', async () => {
    const { gateway } = setup([answer]);
    await expect(gateway.structured(Verdict, { ...REQUEST, timeoutMs: 2_147_483_647 })).resolves.toMatchObject({ data: { ok: true } });
  });

  it.each<[string, Partial<GatewayRequest>]>([
    ['a timeout of zero', { timeoutMs: 0 }],
    ['a task that is only spaces', { task: '  ' }],
    ['a system block that is only whitespace', { system: ['Triage the ticket', ' \n '] }],
    [
      'a message whose role is neither user nor assistant',
      { messages: [{ role: 'system', content: 'Fictional override' }, { role: 'user', content: 'Ticket' }] as unknown as GatewayRequest['messages'] },
    ],
  ])('refuses %s before reading or sending anything', async (_name, partial) => {
    const { gateway, requests, harness } = setup([]);
    expect(await failure(gateway.structured(Verdict, { ...REQUEST, ...partial }))).toMatchObject({ code: 'invalid_request' });
    expect(harness.windowsRequested).toEqual([]);
    expect(harness.ledger).toEqual([]);
    expect(requests).toHaveLength(0);
  });
});

describe('a config store that answers with the row of another task', () => {
  it('is refused: the call does not go out with the other model', async () => {
    const { gateway, harness, requests } = setup([]);
    harness.stores.config.tasks.set('triage', TASKS[1]);
    expect(await failure(gateway.structured(Verdict, REQUEST))).toMatchObject({ code: 'invalid_config' });
    expect(requests).toHaveLength(0);
    expect(harness.ledger).toEqual([]);
  });
});

describe('the schema that is sent', () => {
  it('counts only optional properties against the limit of 24: 30 required ones are accepted', () => {
    const wide = z.object(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`field${i}`, z.string()])));
    expect(toApiJsonSchema(z.toJSONSchema(wide, { io: 'input' }))).toMatchObject({ required: expect.arrayContaining(['field0', 'field29']) });
  });

  it('a format the API does not accept moves into the description', () => {
    const sent = toApiJsonSchema(z.toJSONSchema(z.object({ phone: z.e164() }), { io: 'input' })) as { properties: { phone: Record<string, unknown> } };
    expect(sent.properties.phone).not.toHaveProperty('format');
    expect(sent.properties.phone['description']).toContain('"format":"e164"');
  });
});

describe('the span of a call', () => {
  it('lasts what the monotonic clock says, and counts 1-hour cache writes as input', async () => {
    let mono = 5000;
    const api = fakeApi([
      () => {
        mono += 1234;
        return jsonResponse(
          fakeMessage({
            content: [textBlock('{"ok":true}')],
            usage: fakeUsage({ input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 700, cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 400 } }),
          }),
        );
      },
    ]);
    const { deps } = fakeDeps(api.client);
    const spans: CallSpan[] = [];
    const gateway = createGateway({ ...deps, clock: { now: () => NOW, monotonicMs: () => mono }, observer: { onCall: (span) => void spans.push(span) } });
    await gateway.structured(Verdict, REQUEST);

    expect(spans.map((s) => [s.startTime, s.durationMs])).toEqual([[NOW, 1234]]);
    expect(otelAttributes(spans[0]!)).toMatchObject({ 'gen_ai.usage.input_tokens': 710, 'gen_ai.usage.cache_creation.input_tokens': 700 });
  });
});
