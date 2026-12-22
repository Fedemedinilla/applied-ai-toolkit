// Who the server answers, and what its page shows. The local server holds a real key, so it serves
// its own two names only. The per-minute limit counts a line, not an address: a home or phone line
// usually holds a whole IPv6 /64 and can send each request from a new address in it.

import type { Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAssistantHandler } from '../../../grounded-assistant/src/index.ts';
import { renderMarkdown } from '../../../safe-markdown/src/index.ts';
import { createApp } from '../server/app.ts';
import { createStaticServer } from '../server/static.ts';

const SECRET = 'test-only-history-secret-0123456789abcdef';
const BODY = '{"messages":[{"role":"user","content":"hola"}]}';
const post = () => new Request('http://127.0.0.1:8791/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: BODY });

describe('the Host the local server answers', () => {
  let server: Server;
  let port = 0;
  let calls = 0;

  beforeAll(async () => {
    server = createStaticServer({
      root: import.meta.dirname,
      origin: 'http://127.0.0.1:8791',
      app: async () => {
        calls++;
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise((done) => server.close(done)));

  /** The status line of a turn sent with this Host, as a page of that site would send it. */
  const status = (host: string, line = 'POST /api/assistant'): Promise<string> =>
    new Promise((done, fail) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(`${line} HTTP/1.1\r\nHost: ${host}\r\nOrigin: http://${host}\r\nContent-Type: application/json\r\nContent-Length: ${BODY.length}\r\nConnection: close\r\n\r\n${BODY}`));
      let text = '';
      socket.on('data', (c: Buffer) => (text += c.toString('latin1')));
      socket.on('end', () => done(text.split('\r\n')[0] ?? ''));
      socket.on('error', fail);
    });

  it('its own two names, on its port', async () => {
    expect(await status(`127.0.0.1:${port}`)).toBe('HTTP/1.1 200 OK');
    expect(await status(`localhost:${port}`)).toBe('HTTP/1.1 200 OK');
  });

  it('not the name of a site that resolves to 127.0.0.1, whose page would be same-origin', async () => {
    calls = 0;
    expect(await status(`rebind.example:${port}`)).toBe('HTTP/1.1 403 Forbidden');
    expect(await status(`127.0.0.1.rebind.example:${port}`)).toBe('HTTP/1.1 403 Forbidden');
    expect(await status(`rebind.example:${port}`, 'GET /security-requests.test.ts')).toBe('HTTP/1.1 403 Forbidden');
    expect(calls).toBe(0);
  });
});

describe('the per-minute limit', () => {
  /** The status of one turn from each address, with two turns allowed per minute. */
  async function turns(addresses: string[]): Promise<number[]> {
    // The fake API refuses every call: a turn whose model call failed still counts.
    const handle = createApp({ apiKey: 'sk-ant-test-only', historySecret: SECRET, fetch: async () => new Response('{}', { status: 400 }), now: () => new Date('2026-11-04T18:00:00Z'), log: () => {}, perMinute: 2 });
    const statuses: number[] = [];
    for (const address of addresses) statuses.push((await handle(post(), address)).status);
    return statuses;
  }

  it('one IPv6 /64 is one client, however its addresses are written', async () => {
    expect(await turns(['2001:db8:1:2::1', '2001:db8:1:2:ffff::9', '2001:DB8:1:2:0:0:0:3'])).toEqual([502, 502, 429]);
  });

  it('two /64 are two clients', async () => {
    expect(await turns(['2001:db8:1:2::1', '2001:db8:1:2::2', '2001:db8:1:3::1'])).toEqual([502, 502, 502]);
  });

  it('an IPv4 address is a client of its own, also in its IPv6-mapped form', async () => {
    expect(await turns(['198.51.100.7', '198.51.100.8', '::ffff:198.51.100.7', '198.51.100.7', '::ffff:198.51.100.9'])).toEqual([502, 502, 502, 429, 502]);
  });
});

it('the page renders no link from a reply with a link inside a link', async () => {
  const handler = createAssistantHandler({ historySecret: SECRET, propose: async () => ({ booking: null, reply: 'Mirá [x[esto](b)](/logout) y **listo**.' }) });
  const { reply } = (await (await handler(post())).json()) as { reply: string };
  // With the options src/main.ts passes.
  const html = renderMarkdown(reply, { internalHosts: [], externalHosts: [], mailto: false });
  expect(html).toContain('<strong>listo</strong>');
  expect(html).not.toContain('<a ');
});
