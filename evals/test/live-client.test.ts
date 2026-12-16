import { createServer, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveClient } from '../scripts/cli.ts';

// The live scripts' client against a local HTTP port, with a placeholder key: nothing leaves the
// machine. A response that ends early is a 2xx the API may already have billed, so the client
// must not send it again; the SDK retries other failures within maxRetries.

type Reply = (res: ServerResponse) => void;

const MESSAGE = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content: [{ type: 'text', text: 'ok' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

/** Headers and half a body of a 200, then the socket closes: fetch fails the read with "terminated". */
const cutBody: Reply = (res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000', 'request-id': 'req_cut' });
  res.write('{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"te');
  setTimeout(() => res.destroy(), 10);
};

const overloaded: Reply = (res) => {
  res.writeHead(529, { 'content-type': 'application/json', 'retry-after-ms': '1' });
  res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
};

const ok: Reply = (res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_ok' });
  res.end(JSON.stringify(MESSAGE));
};

async function serve(replies: readonly Reply[]): Promise<{ readonly url: string; readonly requests: () => number; close(): void }> {
  let requests = 0;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const reply = replies[Math.min(requests, replies.length - 1)];
      requests += 1;
      reply?.(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { url: `http://127.0.0.1:${address.port}`, requests: () => requests, close: () => void server.close() };
}

async function call(url: string, maxRetries: number): Promise<unknown> {
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-placeholder-test');
  vi.stubEnv('ANTHROPIC_AUTH_TOKEN', '');
  vi.stubEnv('ANTHROPIC_BASE_URL', url);
  const client = liveClient({ timeout: 5000, maxRetries });
  return client.messages.create({ model: 'claude-sonnet-5-5', max_tokens: 10, messages: [{ role: 'user', content: 'x' }] }).then(
    (message) => message,
    (error: unknown) => error,
  );
}

describe('liveClient', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([2, 4])('a 2xx whose body is cut is sent once, with maxRetries %i', async (maxRetries) => {
    const { url, requests, close } = await serve([cutBody, ok]);
    try {
      const result = await call(url, maxRetries);
      expect(requests()).toBe(1);
      expect(result).toBeInstanceOf(Error);
    } finally {
      close();
    }
  });

  it('an HTTP error is still retried within maxRetries', async () => {
    const { url, requests, close } = await serve([overloaded, ok]);
    try {
      expect(await call(url, 2)).toMatchObject({ id: 'msg_1' });
      expect(requests()).toBe(2);
    } finally {
      close();
    }
  });
});

describe('liveClient retries only an HTTP error', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const badRequest: Reply = (res) => {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'bad' } }));
  };
  /** The request arrived and the socket closes before any header: it may have been billed. */
  const closedBeforeHeaders: Reply = (res) => {
    res.socket?.destroy();
  };

  it("leaves the SDK's own retries off", () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-placeholder-test');
    expect(liveClient({ timeout: 5000, maxRetries: 4 }).maxRetries).toBe(0);
  });

  it('stops after maxRetries and returns the last error', async () => {
    const { url, requests, close } = await serve([overloaded]);
    try {
      expect(await call(url, 2)).toMatchObject({ status: 529 });
      expect(requests()).toBe(3);
    } finally {
      close();
    }
  });

  it.each([
    ['a 400', badRequest],
    ['a connection closed after the request, before the headers', closedBeforeHeaders],
  ])('does not send again after %s', async (_name, reply) => {
    const { url, requests, close } = await serve([reply, ok]);
    try {
      expect(await call(url, 4)).toBeInstanceOf(Error);
      expect(requests()).toBe(1);
    } finally {
      close();
    }
  });
});
