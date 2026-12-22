// The numbers the README states, with the default configuration, each at its last accepted value and
// one step past it. A fake clock and the fake Resend of test/helpers.

import { describe, expect, it } from 'vitest';
import { createContactHandler, createLimiter, resendTransport, type ContactConfig, type ContactEvent } from '../src/index.ts';
import { FAKE_KEY, fakeResend } from './helpers/fake-resend.ts';

const SITE = 'https://studio.example';
const T0 = Date.UTC(2026, 10, 4, 15, 0, 0);
const CONFIG = {
  to: 'owner@studio.example',
  from: 'Example Studio <hello@studio.example>',
  publicAddress: 'hello@studio.example',
  siteName: 'Example Studio',
  homeUrl: { en: '/', es: '/es/' },
} as const;

function setup(over: Partial<ContactConfig> = {}) {
  const resend = fakeResend();
  const events: ContactEvent[] = [];
  let clock = T0;
  const handler = createContactHandler({
    ...CONFIG,
    transport: resendTransport({ apiKey: FAKE_KEY, baseUrl: 'https://resend.test', fetch: resend.fetch }),
    now: () => clock,
    log: (e) => events.push(e),
    ...over,
  });
  return { resend, events, handler, advance: (ms: number) => void (clock += ms) };
}

const fields = (over: Record<string, unknown> = {}) => ({ full_name: 'Ana', reply_email: 'ana@visitor.example', body: 'Hello there.', ...over });
const post = (body: string | null, headers: Record<string, string> = {}) =>
  new Request(`${SITE}/api/contact`, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...headers }, body });
const json = (over: Record<string, unknown> = {}) => post(JSON.stringify(fields(over)));
/** A valid submit of exactly `bytes` bytes. */
const sized = (bytes: number): string => JSON.stringify(fields({ pad: 'x'.repeat(bytes - JSON.stringify(fields({ pad: '' })).length) }));
const from = { clientAddress: '198.51.100.20' };

describe('the default limit: five accepted sends in fifteen minutes', () => {
  it('holds for the whole window and not a millisecond longer', async () => {
    const s = setup();
    const status = async () => (await s.handler(json(), from)).status;
    for (let i = 0; i < 5; i++) expect(await status()).toBe(200);
    expect(await status()).toBe(429);
    s.advance(15 * 60_000 - 1);
    expect(await status()).toBe(429);
    s.advance(1);
    expect(await status()).toBe(200);
  });

  it('counts every caller with no clientAddress as one', async () => {
    const s = setup();
    const answers: number[] = [];
    for (let i = 0; i < 6; i++) answers.push((await s.handler(json())).status);
    expect(answers).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('the map keeps 10,000 keys and drops the oldest past that', () => {
    const survives = (others: number): boolean => {
      const limited = createLimiter({ max: 1, windowMs: 1_000 }, () => 0);
      limited('first');
      for (let i = 0; i < others; i++) limited(`k${i}`);
      return limited('first');
    };
    expect(survives(9_999)).toBe(true);
    expect(survives(10_000)).toBe(false);
  });
});

describe('the clock: 2,500 ms by default', () => {
  it.each([
    ['a string', (at: number) => String(at)],
    ['a number', (at: number) => at],
  ])('drops a submit 2,499 ms after render and sends one at 2,500, with rendered_at as %s', async (_name, encode) => {
    const fast = setup();
    await fast.handler(json({ rendered_at: encode(T0 - 2_499) }), from);
    expect(fast.resend.sent).toHaveLength(0);
    const slow = setup();
    await slow.handler(json({ rendered_at: encode(T0 - 2_500) }), from);
    expect(slow.resend.sent).toHaveLength(2);
  });
});

describe('the body limit', () => {
  it.each([
    ['declared in Content-Length', true],
    ['not declared', false],
  ])('64 KiB by default, %s: the last byte gets in and the next one does not', async (_name, declare) => {
    const at = async (bytes: number) => (await setup().handler(post(sized(bytes), declare ? { 'content-length': String(bytes) } : {}), from)).status;
    expect(await at(64 * 1024)).toBe(200);
    expect(await at(64 * 1024 + 1)).toBe(413);
  });
});

describe('the fields', () => {
  it('a message of two characters is enough, and spaces do not count', async () => {
    expect((await setup().handler(json({ body: 'ok' }), from)).status).toBe(200);
    expect((await setup().handler(json({ body: ' x  ' }), from)).status).toBe(400);
  });

  it('spaces around the address are not part of it', async () => {
    const s = setup();
    expect((await s.handler(json({ reply_email: '  ana@visitor.example ' }), from)).status).toBe(200);
    expect(s.resend.sent[1]?.to).toBe('ana@visitor.example');
  });

  it('quotes 300 characters whole, and marks the cut at 301', async () => {
    for (const [length, quoted] of [
      [300, 'm'.repeat(300)],
      [301, `${'m'.repeat(300)}…`],
    ] as const) {
      const s = setup();
      await s.handler(json({ body: 'm'.repeat(length) }), from);
      expect(s.resend.sent[1]?.text).toContain(`\n\n${quoted}\n\n`);
    }
  });
});

describe('the config', () => {
  it('needs a sender, and a public address that is one address', () => {
    expect(() => setup({ from: '' })).toThrow(/`from`/u);
    expect(() => setup({ publicAddress: 'a@studio.example, b@studio.example' })).toThrow(/`publicAddress`/u);
    expect(() => setup({ publicAddress: '' })).toThrow(/`publicAddress`/u);
  });
});

describe('the events', () => {
  it('say why a submit went nowhere, with a code and nothing else', async () => {
    const s = setup({ maxBodyBytes: 1_024, rateLimit: { max: 1, windowMs: 1_000 } });
    s.resend.failCall(1, 'network');
    await s.handler(json(), from);
    await s.handler(json(), from);
    await s.handler(json(), from);
    await s.handler(post(sized(1_025)), from);
    await s.handler(post('x', { 'content-type': 'text/plain' }), from);
    await s.handler(json({ reply_email: 'no' }), from);
    await s.handler(post('{}', { origin: 'https://evil.example' }), from);
    expect(s.events).toEqual([
      { kind: 'send_failed' },
      { kind: 'sent', acknowledged: true },
      { kind: 'rejected', reason: 'limited' },
      { kind: 'rejected', reason: 'too_large' },
      { kind: 'rejected', reason: 'media_type' },
      { kind: 'rejected', reason: 'invalid' },
      { kind: 'rejected', reason: 'origin' },
    ]);
  });
});

describe('the Resend adapter', () => {
  const message = { from: 'S <hello@studio.example>', to: 'v@visitor.example', replyTo: 'hello@studio.example', subject: 's', html: '<p>h</p>', text: 't' };

  it('an empty id is not an id', async () => {
    const fetch = async () => new Response('{"id":""}', { status: 200 });
    await expect(resendTransport({ apiKey: FAKE_KEY, fetch }).send(message)).rejects.toThrow(/without an id/u);
  });

  it('gives up on a provider that does not answer within timeoutMs', async () => {
    // Settles only when the request is aborted, as a connection that hangs would.
    const fetch: typeof globalThis.fetch = (_url, init) =>
      new Promise((_done, fail) => {
        const signal = init?.signal;
        if (!signal) return fail(new Error('the request has no signal to abort it'));
        signal.addEventListener('abort', () => fail(signal.reason as Error));
      });
    await expect(resendTransport({ apiKey: FAKE_KEY, fetch, timeoutMs: 20 }).send(message)).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
