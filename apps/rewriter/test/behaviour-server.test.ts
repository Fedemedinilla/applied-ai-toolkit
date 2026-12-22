// Holds that the rewriter works as the README runs it locally: the dev server passes a request to
// the handler and its answer back whole, and a handler built from the environment reports the
// service off without a key. A loopback port; no key is used and nothing is called.

import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createDevServer } from '../server/dev-server.ts';
import { createHandlerFromEnv } from '../server/index.ts';

const servers: Array<ReturnType<typeof createDevServer>> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

describe('the dev server', () => {
  it('hands the handler the method, headers and body, and sends its status and headers back', async () => {
    const seen: unknown[] = [];
    const server = createDevServer(async (request) => {
      seen.push([request.method, new URL(request.url).pathname, request.headers.get('content-type'), request.headers.get('sec-fetch-site'), await request.text()]);
      return new Response('{"error":"model_unavailable"}', { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '7' } });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const answer = await new Promise<unknown[]>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: '/api/rewrite', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => (text += c.toString('utf8')));
        res.on('end', () => resolve([res.statusCode, res.headers['retry-after'], res.headers['content-type'], text]));
      });
      req.on('error', reject);
      req.end('{"text":"¿lo vemos?"}');
    });
    expect(seen).toEqual([['POST', '/api/rewrite', 'application/json', 'same-origin', '{"text":"¿lo vemos?"}']]);
    expect(answer).toEqual([503, '7', 'application/json', '{"error":"model_unavailable"}']);
  });
});

describe('the handler built from the environment', () => {
  const health = async (env: Record<string, string>): Promise<[number, unknown]> => {
    const response = await createHandlerFromEnv(env)(new Request('http://rewriter.test/api/health'));
    return [response.status, await response.json()];
  };

  it('reports the service off without a key and on with one, with no call', async () => {
    expect(await health({})).toEqual([503, { ok: false }]);
    expect(await health({ ANTHROPIC_API_KEY: '   ' })).toEqual([503, { ok: false }]);
    expect(await health({ ANTHROPIC_API_KEY: 'sk-fake-not-a-key' })).toEqual([200, { ok: true }]);
  });
});
