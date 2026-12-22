// Holds the promises the README makes for the API: one test every 3 seconds per device, bodies of
// at most 4096 bytes, a delay of at most 5 seconds that really waits, no push outside the known
// services, a diagnosis that names what is missing, and rotated keys stored in place. Fake sender,
// no network.

import { describe, expect, it, vi } from 'vitest';
import { createHandler, type HandlerDeps } from '../server/handler.ts';
import type { Sender } from '../server/push.ts';
import { memoryStore, type SubscriptionStore } from '../server/store.ts';
import { generateVapidPair } from '../server/vapid.ts';
import { fakeDevice } from './helpers/fake-push-service.ts';

const vapid = { ...generateVapidPair(), subject: 'mailto:lab@example.test' };
const BASE = 'http://lab.test/';

function setup(overrides: Partial<HandlerDeps> = {}) {
  const sent: string[] = [];
  const send: Sender = async (sub) => {
    sent.push(sub.endpoint);
  };
  const store = memoryStore();
  const handler = createHandler({ store, send, vapid, allowAnyEndpoint: true, now: () => 1_000_000, ...overrides });
  const call = async (path: string, body?: unknown): Promise<[number, Record<string, unknown>]> => {
    const response = await handler(
      new Request(BASE + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
    );
    return [response.status, (await response.json()) as Record<string, unknown>];
  };
  return { handler, store, sent, call };
}

describe('one test every 3 seconds per device', () => {
  it('still holds for a device after another one was tested', async () => {
    const { call, sent } = setup();
    const a = fakeDevice('a');
    const b = fakeDevice('b');
    await call('api/subscribe', a);
    await call('api/subscribe', b);
    expect((await call('api/test', { endpoint: a.endpoint, kind: 'test' }))[0]).toBe(200);
    expect((await call('api/test', { endpoint: b.endpoint, kind: 'test' }))[0]).toBe(200);
    expect((await call('api/test', { endpoint: a.endpoint, kind: 'test' }))[0]).toBe(429);
    expect(sent).toEqual([a.endpoint, b.endpoint]);
  });
});

describe('sizes', () => {
  const sized = (bytes: number): string => {
    const raw = JSON.stringify(fakeDevice('size'));
    return raw + ' '.repeat(bytes - Buffer.byteLength(raw));
  };

  it('takes a body of 4096 bytes and refuses 4097', async () => {
    const { call } = setup();
    expect((await call('api/subscribe', sized(4096)))[0]).toBe(201);
    expect(await call('api/subscribe', sized(4097))).toEqual([413, { error: 'payload_too_large' }]);
  });

  it('refuses a larger Content-Length before reading', async () => {
    const { handler } = setup();
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1;
          controller.enqueue(new TextEncoder().encode(JSON.stringify(fakeDevice('len'))));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request(`${BASE}api/subscribe`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '4097' }, body, duplex: 'half' } as RequestInit);
    expect((await handler(request)).status).toBe(413);
    expect(pulled).toBe(0);
  });

  it('refuses a delay of 6 seconds without waiting', async () => {
    const slept: number[] = [];
    const { call } = setup({ sleep: async (ms) => void slept.push(ms) });
    const device = fakeDevice('d');
    await call('api/subscribe', device);
    expect((await call('api/test', { endpoint: device.endpoint, kind: 'test', delaySeconds: 6 }))[0]).toBe(400);
    expect(slept).toEqual([]);
  });

  it('takes a delay of 5 seconds, and waits it before sending', async () => {
    const { call, sent } = setup();
    const device = fakeDevice('w');
    await call('api/subscribe', device);
    vi.useFakeTimers();
    try {
      const pending = call('api/test', { endpoint: device.endpoint, kind: 'test', delaySeconds: 5 });
      await vi.advanceTimersByTimeAsync(4999);
      expect(sent).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual([device.endpoint]);
      expect((await pending)[0]).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what is refused', () => {
  it('a p256dh that is not an uncompressed point', async () => {
    const { call, store } = setup();
    const device = fakeDevice('p');
    const bytes = Buffer.from(device.keys.p256dh, 'base64url');
    bytes[0] = 0x05;
    expect(await call('api/subscribe', { ...device, keys: { ...device.keys, p256dh: bytes.toString('base64url') } })).toEqual([400, { error: 'invalid_subscription' }]);
    expect(await store.list()).toEqual([]);
  });

  it('a push endpoint with a user name or a password alone', async () => {
    const { call, store } = setup({ allowAnyEndpoint: false });
    const { keys } = fakeDevice('u');
    for (const endpoint of ['https://someone@web.push.apple.com/a', 'https://:secret@web.push.apple.com/a']) {
      expect(await call('api/subscribe', { endpoint, keys })).toEqual([400, { error: 'unknown_push_service' }]);
    }
    expect(await store.list()).toEqual([]);
    expect((await call('api/subscribe', { endpoint: 'https://web.push.apple.com/a', keys }))[0]).toBe(201);
  });
});

describe('the diagnosis', () => {
  const problems = async (config: HandlerDeps['vapid']) => (await setup({ vapid: config }).call('api/diagnose'))[1]['problems'];

  it('names a private key that is not 32 bytes', async () => {
    expect(await problems({ ...vapid, privateKey: 'abc' })).toEqual(['private_key_format', 'no_subscriptions']);
  });

  it('says the keys are missing when only one of them is', async () => {
    expect(await problems({ ...vapid, privateKey: '' })).toEqual(['vapid_keys_missing', 'no_subscriptions']);
    expect(await problems({ ...vapid, publicKey: '' })).toEqual(['vapid_keys_missing', 'no_subscriptions']);
  });
});

describe('the store', () => {
  it('updates a device when only its auth secret, or only its key, rotated', async () => {
    const { call, store } = setup();
    const device = fakeDevice('one');
    const other = fakeDevice('two').keys;
    await call('api/subscribe', device);
    const auth = { endpoint: device.endpoint, keys: { p256dh: device.keys.p256dh, auth: other.auth } };
    expect(await call('api/subscribe', auth)).toEqual([200, { result: 'updated' }]);
    expect((await store.get(device.endpoint))?.keys).toEqual(auth.keys);
    const key = { endpoint: device.endpoint, keys: { p256dh: other.p256dh, auth: other.auth } };
    expect(await call('api/subscribe', key)).toEqual([200, { result: 'updated' }]);
    expect((await store.get(device.endpoint))?.keys).toEqual(key.keys);
  });

  it('holds at most 500 devices by default', async () => {
    const store = memoryStore();
    const keys = fakeDevice('cap').keys;
    for (let i = 0; i < 501; i += 1) await store.put({ endpoint: `https://push.example.test/${i}`, keys });
    const rows = await store.list();
    expect(rows).toHaveLength(500);
    expect(await store.get('https://push.example.test/0')).toBeUndefined();
  });

  it('still answers gone when the row of a 410 cannot be removed, and says it was not', async () => {
    const rows = memoryStore();
    const store: SubscriptionStore = { ...rows, remove: async () => Promise.reject(new Error('db down')) };
    const gone: Sender = async () => Promise.reject(Object.assign(new Error('gone'), { statusCode: 410 }));
    const { call } = setup({ store, send: gone });
    const device = fakeDevice('g');
    await call('api/subscribe', device);
    expect(await call('api/test', { endpoint: device.endpoint, kind: 'test' })).toEqual([410, { error: 'gone', statusCode: 410, removed: false }]);
  });
});
