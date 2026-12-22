// Holds what the README promises of the server: a monthly spending cap with no option set, "busy"
// for every retryable API error, a local server that passes on the caller's address and the app's
// answer, and a refusal to start without a history secret of 32 bytes. A fake API and loopback
// only; nothing needs a key.

import { spawnSync } from 'node:child_process';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { MODEL } from '../server/model.ts';
import { createStaticServer } from '../server/static.ts';

const SECRET = 'test-only-history-secret-0123456789abcdef';
const post = (): Request =>
  new Request('http://127.0.0.1:8791/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"messages":[{"role":"user","content":"hola"}]}' });

const answer = (inputTokens: number) => (): Response =>
  new Response(
    JSON.stringify({
      id: 'msg_fake',
      type: 'message',
      role: 'assistant',
      model: MODEL,
      content: [{ type: 'text', text: JSON.stringify({ booking: null, reply: 'Hola.' }), citations: null }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, service_tier: 'standard' },
    }),
    { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_fake' } },
  );

const failure = (status: number, type: string) => (): Response =>
  new Response(JSON.stringify({ type: 'error', error: { type, message: 'fake' } }), { status, headers: { 'content-type': 'application/json', 'retry-after': '0' } });

function app(reply: () => Response) {
  let requests = 0;
  const handle = createApp({
    apiKey: 'sk-ant-test-only',
    historySecret: SECRET,
    now: () => new Date('2026-11-04T18:00:00Z'),
    log: () => {},
    fetch: async () => {
      requests += 1;
      return reply();
    },
  });
  return { turn: () => handle(post(), '192.0.2.10'), requests: () => requests };
}

describe('the monthly cap with no option set', () => {
  it('stops at US$5: once it is spent, nothing else leaves', async () => {
    // 1,500,000 input tokens at US$2 per million: US$3 a turn. The second one still fits.
    const { turn, requests } = app(answer(1_500_000));
    expect((await turn()).status).toBe(200);
    expect((await turn()).status).toBe(200);
    const next = await turn();
    expect([next.status, await next.json()]).toEqual([503, { error: 'unavailable' }]);
    expect(requests()).toBe(2);
  });
});

describe('a retryable API error', () => {
  for (const [status, type] of [[429, 'rate_limit_error'], [500, 'api_error'], [529, 'overloaded_error']] as const) {
    it(`${status} answers 429 busy`, async () => {
      const response = await app(failure(status, type)).turn();
      expect([response.status, await response.json()]).toEqual([429, { error: 'busy' }]);
    }, 20_000);
  }
});

describe('the local server in front of the app', () => {
  let server: Server;
  let port = 0;
  const addresses: string[] = [];

  beforeAll(async () => {
    server = createStaticServer({
      root: import.meta.dirname,
      origin: 'http://127.0.0.1:8791',
      app: async (_request, clientAddress) => {
        addresses.push(clientAddress);
        return new Response('{"error":"limited"}', { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '60' } });
      },
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise((done) => server.close(done)));

  it('gives the app the address of the socket and answers with its status and headers', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/assistant`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(addresses).toEqual(['127.0.0.1']);
    expect([response.status, response.headers.get('retry-after'), await response.json()]).toEqual([429, '60', { error: 'limited' }]);
  });
});

describe('starting the server', () => {
  const serve = fileURLToPath(new URL('../server/serve.ts', import.meta.url));

  for (const [name, secret] of [['no history secret', undefined], ['a secret of 31 bytes', 'x'.repeat(31)]] as const) {
    it(`refuses with ${name}`, () => {
      // Only PATH and the secret: no key can reach the process.
      const env = { PATH: process.env['PATH'] ?? '', ...(secret ? { ASSISTANT_HISTORY_SECRET: secret } : {}) };
      const run = spawnSync(process.execPath, [serve], { env, encoding: 'utf8', timeout: 20_000 });
      expect(run.status).toBe(2);
      expect(run.stderr).toContain('ASSISTANT_HISTORY_SECRET');
      expect(run.stdout).toBe('');
    }, 30_000);
  }
});
