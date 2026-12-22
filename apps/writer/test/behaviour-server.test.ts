// Holds that the writer works as the README runs it locally: the dev server passes a request to the
// real handler and its answer back whole, and a handler built from the environment reports the
// service off without a key. A loopback port and the fake API; no key is used.

import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createDevServer } from '../server/dev-server.ts';
import { createHandler, type Handler } from '../server/handler.ts';
import { createHandlerFromEnv } from '../server/index.ts';
import { createWriterModel } from '../server/model.ts';
import { apiError, fakeAnthropic, streamed, type Reply } from './fake-anthropic.ts';
import { realConfig } from './raw-config.ts';

const servers: Array<ReturnType<typeof createDevServer>> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

async function start(replies: readonly Reply[]): Promise<number> {
  const api = fakeAnthropic(replies);
  const { gateway } = createWriterModel({ apiKey: 'sk-fake', fetch: api.fetch, log: () => undefined });
  const handler: Handler = createHandler({ config: realConfig(), gateway, now: () => new Date('2026-11-04T13:30:00Z') });
  const server = createDevServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function post(port: number, payload: string): Promise<{ status: number; headers: Record<string, unknown>; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: '/api/draft', headers: { 'content-type': 'application/json' } }, (res) => {
      let text = '';
      res.on('data', (c: Buffer) => (text += c.toString('utf8')));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, json: JSON.parse(text) as Record<string, unknown> }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const PAYLOAD = JSON.stringify({ role: 'docente', category: 'reunion-familias', messages: [{ role: 'user', content: 'Reunión de familias el jueves.' }] });

describe('the dev server', () => {
  it('hands the handler the headers and the body, and sends its answer back', async () => {
    const port = await start([streamed('[[TITULOS]]\nA: Uno\nB: Dos\n[[/TITULOS]]')]);
    const answer = await post(port, PAYLOAD);
    expect(answer.status).toBe(200);
    expect(answer.json['titles']).toEqual(['Uno', 'Dos']);
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('passes on the status and retry-after of an overloaded API', async () => {
    const port = await start([apiError(529, 'overloaded_error', { 'retry-after': '7' })]);
    const answer = await post(port, PAYLOAD);
    expect([answer.status, answer.headers['retry-after'], answer.json]).toEqual([503, '7', { error: 'model_unavailable' }]);
  });
});

describe('the handler built from the environment', () => {
  const health = async (env: Record<string, string>): Promise<[number, unknown]> => {
    const response = await createHandlerFromEnv(env)(new Request('http://writer.test/api/health'));
    return [response.status, await response.json()];
  };

  it('reports the service off without a key and on with one, with no call', async () => {
    expect(await health({})).toEqual([503, { ok: false }]);
    expect(await health({ ANTHROPIC_API_KEY: '   ' })).toEqual([503, { ok: false }]);
    expect(await health({ ANTHROPIC_API_KEY: 'sk-fake-not-a-key' })).toEqual([200, { ok: true }]);
  });
});
