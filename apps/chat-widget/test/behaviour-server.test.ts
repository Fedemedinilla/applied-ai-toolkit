// Holds what a deploy runs and the handler tests do not: the Node server sends its pages with the
// policy, serves nothing outside the build and passes the handler the body and the caller's
// address, and SqlStore closes a turn with its model, tokens and cost. A real socket on 127.0.0.1
// and Postgres in process (PGlite). Fictional data only.

import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeServer, CSP, SOCKET_IP } from '../server/node-http.ts';
import { SqlStore } from '../server/sql-store.ts';

let root = '';
let port = 0;
let stop: () => Promise<void> = async () => undefined;
const seen: Array<{ ip: string | null; method: string; body: string; type: string | null }> = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'chat-widget-server-'));
  const dir = join(root, 'site');
  await mkdir(join(dir, 'embed'), { recursive: true });
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'index.html'), '<!doctype html><title>Vivero</title>');
  await writeFile(join(dir, 'embed', 'chat.js'), '// loader');
  await writeFile(join(dir, 'assets', 'panel-abc123.js'), '// panel');
  await writeFile(join(root, 'outside.txt'), 'not part of the build');
  const server = createNodeServer({
    dir,
    handler: async (request) => {
      seen.push({ ip: SOCKET_IP.get(request) ?? null, method: request.method, body: await request.text(), type: request.headers.get('content-type') });
      return new Response('{"reply":"Hola."}', { status: 201, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
  stop = () => new Promise((resolve) => server.close(() => resolve()));
});

afterAll(async () => {
  await stop();
  await rm(root, { recursive: true, force: true });
});

/** A raw GET, so the path reaches the server as written. */
async function raw(target: string): Promise<string> {
  const socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
  let data = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    data += chunk;
  });
  await once(socket, 'close');
  return data;
}

describe('the Node server', () => {
  const get = (path: string): Promise<Response> => fetch(`http://127.0.0.1:${port}${path}`);

  it('sends its pages with the content security policy and nosniff', async () => {
    const page = await get('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toBe(CSP);
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('caches the loader five minutes, hashed assets for good and pages not at all', async () => {
    expect((await get('/embed/chat.js')).headers.get('cache-control')).toBe('public, max-age=300');
    expect((await get('/assets/panel-abc123.js')).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await get('/')).headers.get('cache-control')).toBe('no-cache');
  });

  it('serves nothing outside the build folder', async () => {
    for (const target of ['/..%2foutside.txt', '/assets/..%2f..%2foutside.txt']) {
      const answer = await raw(target);
      expect(answer.split('\r\n')[0]).toBe('HTTP/1.1 404 Not Found');
      expect(answer).not.toContain('not part of the build');
    }
  });

  it('hands the handler the body and the socket address, and returns its status and headers', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/widget/chat`, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: '{"q":"¿abren hoy?"}' });
    expect(seen.at(-1)).toEqual({ ip: '127.0.0.1', method: 'POST', body: '{"q":"¿abren hoy?"}', type: 'text/plain;charset=UTF-8' });
    expect(response.status).toBe(201);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(await response.text()).toBe('{"reply":"Hola."}');
  });
});

describe('closing a turn', () => {
  const tenant = { tenantId: 'panaderia-sol', accountId: '11111111-1111-4111-8111-111111111111', email: 'owner@panaderia-sol.example', allowedDomains: ['panaderia-sol.example'] };
  const turn = (n: number) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, tenantId: tenant.tenantId, sessionId: '33333333-3333-4333-8333-333333333333', at: new Date('2026-11-04T12:00:00Z') });

  it('writes the model, the tokens and the cost in Postgres, once', async () => {
    const db = await PGlite.create();
    await db.exec(await readFile(join(import.meta.dirname, '../sql/schema.sql'), 'utf8'));
    const store = new SqlStore(db);
    await store.createTenant(tenant);
    await store.reserveTurn(turn(1));
    await store.reserveTurn(turn(2));
    await store.finishTurn(turn(1).id, { status: 'answered', model: 'claude-sonnet-5-5', inputTokens: 1200, outputTokens: 80, costUsd: 0.0032 });
    await store.finishTurn(turn(1).id, { status: 'answered', model: 'other', inputTokens: 1, outputTokens: 1, costUsd: 9 });
    await store.finishTurn(turn(2).id, { status: 'failed', errorCode: 'overloaded' });
    const { rows } = await db.query('select status, model, input_tokens, output_tokens, cost_usd::float as cost, error_code from widget_turns order by id');
    expect(rows).toEqual([
      { status: 'answered', model: 'claude-sonnet-5-5', input_tokens: 1200, output_tokens: 80, cost: 0.0032, error_code: null },
      { status: 'failed', model: null, input_tokens: null, output_tokens: null, cost: null, error_code: 'overloaded' },
    ]);
    await db.close();
  }, 30_000);
});
