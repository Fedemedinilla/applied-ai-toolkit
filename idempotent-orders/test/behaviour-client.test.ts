// The client keeps the retry protocol of the README when an answer is missing, odd or late: the next
// tap sends again, only the listed answers are retried, no malformed answer reads as a success, an
// abort ends the call, and ActionKey keeps one key for 24 hours. Through the public API, against the
// real SQL in PGlite behind the fake PostgREST.
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ActionKey, createOrdersClient, type KeyStorage, type OrdersClientOptions, type PlaceRequest } from '../src/index.ts';
import { count, key, onHand, openDb, orderOf, place, resetDb, seedProducts } from './helpers/db.ts';
import { FakePostgrest } from './helpers/fake-postgrest.ts';

let db: PGlite;
let fake: FakePostgrest;
let widgetA: number;
let sleeps: number[];

beforeAll(async () => {
  db = await openDb();
  fake = new FakePostgrest(db);
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await resetDb(db);
  fake.reset();
  sleeps = [];
  [widgetA] = await seedProducts(db, [{ name: 'Widget A', priceCents: 450, onHand: 10 }]);
});

const base = (overrides: Partial<OrdersClientOptions> = {}): OrdersClientOptions => ({
  url: 'https://db.example.test/rest/v1',
  fetch: fake.fetch,
  ...overrides,
});

const client = (overrides: Partial<OrdersClientOptions> = {}) =>
  createOrdersClient(base({ sleep: async (ms) => void sleeps.push(ms), random: () => 0.5, ...overrides }));

const request = (k = key()): PlaceRequest => ({ key: k, customerId: 'shop-1', lines: [{ productId: widgetA, quantity: 2 }] });

const pendingOrder = async (quantity = 4): Promise<number> =>
  orderOf(await place(db, key(), 'shop-1', [{ product_id: widgetA, quantity }])).id;

describe('the next tap on the same client', () => {
  it('sends again after an unknown answer, with the same key', async () => {
    const c = client();
    const r = request();
    fake.failAlways('place_order', 'drop-before');
    fake.fail('find_order', 'drop-before');
    expect(await c.placeOrder(r)).toMatchObject({ kind: 'unknown' });

    fake.reset();
    expect(await c.placeOrder(r)).toMatchObject({ kind: 'placed', requests: 1 });
    expect(fake.count('place_order')).toBe(1);
    expect(await count(db, 'orders')).toBe(1);
  });
});

describe('which answers are retried', () => {
  it.each([408, 429, 500, 599])('retries a %s', async (status) => {
    fake.fail('place_order', { status });
    expect(await client().placeOrder(request())).toMatchObject({ kind: 'placed', requests: 2 });
  });

  it('still waits and retries when Retry-After equals maxDelayMs', async () => {
    fake.fail('place_order', { status: 503, retryAfter: '2' });
    expect(await client({ maxDelayMs: 2000 }).placeOrder(request())).toMatchObject({ kind: 'placed', requests: 2 });
    expect(sleeps).toEqual([2000]);
  });

  it('reports not_deployed only for a 404 that carries PGRST202', async () => {
    fake.fail('place_order', { status: 404, body: { code: 'PGRST125' } });
    expect(await client().placeOrder(request())).toMatchObject({ kind: 'rejected', reason: 'refused', status: 404 });
  });
});

describe('what the result carries', () => {
  it('returns the stored lines with their unit price', async () => {
    const r = await client().placeOrder(request());
    expect(r.kind === 'placed' && r.order.lines).toEqual([{ productId: widgetA, quantity: 2, unitPriceCents: 450 }]);
  });
});

describe('what confirmOrder and the re-read answer', () => {
  it('reports an order confirmed with another key as not_pending on the first answer', async () => {
    const id = await pendingOrder();
    await db.query('select confirm_order($1, 1, $2)', [id, key()]);
    expect(await client().confirmOrder({ orderId: id, expectedVersion: 1, key: key() })).toEqual({
      kind: 'rejected',
      reason: 'not_pending',
      status: 'confirmed',
      requests: 1,
    });
  });

  it('does not take a 2xx of the wrong shape for an answer', async () => {
    const id = await pendingOrder();
    fake.fail('confirm_order', 'wrong-shape-after-commit');
    expect(await client().confirmOrder({ orderId: id, expectedVersion: 1, key: key() })).toMatchObject({
      kind: 'already_confirmed',
      afterLostResponse: true,
      via: 'resend',
      requests: 2,
      order: { id },
    });
    expect(await onHand(db, widgetA)).toBe(6);
  });

  it('says unknown when the answer of the re-read has the wrong shape, for a place and for a confirm', async () => {
    const k = key();
    fake.failAlways('place_order', 'drop-before');
    fake.fail('find_order', 'wrong-shape-after-commit');
    expect(await client().placeOrder(request(k))).toEqual({ kind: 'unknown', key: k, reason: 'retries_exhausted', requests: 4 });

    const id = await pendingOrder();
    fake.reset();
    fake.failAlways('confirm_order', 'drop-before');
    fake.fail('get_order', 'wrong-shape-after-commit');
    expect(await client().confirmOrder({ orderId: id, expectedVersion: 1, key: k })).toEqual({
      kind: 'unknown',
      key: k,
      reason: 'retries_exhausted',
      requests: 4,
    });
  });

  it('flags a confirm found by the re-read as after a lost response', async () => {
    const id = await pendingOrder();
    fake.failAlways('confirm_order', 'drop-after-commit');
    expect(await client().confirmOrder({ orderId: id, expectedVersion: 1, key: key() })).toMatchObject({
      kind: 'already_confirmed',
      afterLostResponse: true,
      via: 'reread',
    });
  });

  it('says aborted when the caller gives up during the re-read', async () => {
    const id = await pendingOrder();
    const k = key();
    const controller = new AbortController();
    fake.failAlways('confirm_order', 'drop-before');
    fake.fail('get_order', 'hang');
    const c = client({
      fetch: (input, init) => {
        if (String(input).endsWith('/rpc/get_order')) setImmediate(() => controller.abort());
        return fake.fetch(input, init);
      },
    });
    expect(await c.confirmOrder({ orderId: id, expectedVersion: 1, key: k }, { signal: controller.signal })).toEqual({
      kind: 'unknown',
      key: k,
      reason: 'aborted',
      requests: 4,
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ['order id 0', { orderId: 0 }],
    ['a fractional order id', { orderId: 1.5 }],
    ['version 0', { expectedVersion: 0 }],
    ['a fractional version', { expectedVersion: 1.5 }],
    ['a version over int4', { expectedVersion: 2_147_483_648 }],
    ['a short key', { key: 'short' }],
  ])('sends nothing for %s', async (_, change) => {
    const r = await client().confirmOrder({ orderId: 1, expectedVersion: 1, key: key(), ...change } as never);
    expect(r).toMatchObject({ kind: 'rejected', reason: 'invalid_request', requests: 0 });
    expect(fake.requests).toHaveLength(0);
  });

  it('sends the largest version an int4 holds', async () => {
    const id = await pendingOrder();
    expect(await client().confirmOrder({ orderId: id, expectedVersion: 2_147_483_647, key: key() })).toMatchObject({
      reason: 'version_conflict',
      currentVersion: 1,
    });
  });
});

describe('aborts and the default wait', () => {
  it('waits with its own timer and retries when no sleep is injected', async () => {
    fake.fail('place_order', { status: 503 });
    const c = createOrdersClient(base({ baseDelayMs: 2 }));
    expect(await c.placeOrder(request())).toMatchObject({ kind: 'placed', requests: 2 });
  });

  it('ends a long backoff as soon as the caller aborts', async () => {
    const controller = new AbortController();
    fake.failAlways('place_order', { status: 503, retryAfter: '30' });
    const c = createOrdersClient(
      base({
        maxDelayMs: 60_000,
        fetch: async (input, init) => {
          const response = await fake.fetch(input, init);
          setTimeout(() => controller.abort(), 20);
          return response;
        },
      }),
    );
    expect(await c.placeOrder(request(), { signal: controller.signal })).toMatchObject({ kind: 'unknown', reason: 'aborted', requests: 1 });
  }, 3000);

  // The request never answers and the client's own timeout is a minute away, so only an abort that
  // reaches the request can end the call inside the test's time.
  it('cancels the request in flight as soon as the caller aborts', async () => {
    const controller = new AbortController();
    fake.fail('place_order', 'hang');
    const c = client({
      timeoutMs: 60_000,
      fetch: (input, init) => {
        setImmediate(() => controller.abort());
        return fake.fetch(input, init);
      },
    });
    expect(await c.placeOrder(request(), { signal: controller.signal })).toMatchObject({ kind: 'unknown', reason: 'aborted', requests: 1 });
  }, 3000);

  it('sends nothing for a signal that was already aborted', async () => {
    const r = await client().placeOrder(request(), { signal: AbortSignal.abort() });
    expect(r).toMatchObject({ kind: 'unknown', reason: 'aborted' });
    expect(fake.requests).toHaveLength(0);
    expect(await count(db, 'orders')).toBe(0);
  });
});

/** A localStorage of one page, with an optional stored value. */
function memory(initial?: string): KeyStorage {
  const values = new Map<string, string>(initial === undefined ? [] : [['checkout', initial]]);
  return {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => void values.set(name, value),
    removeItem: (name) => void values.delete(name),
  };
}

describe('ActionKey', () => {
  it('keeps a key for 24 hours by default, across a reload', () => {
    let now = 1_700_000_000_000;
    const storage = memory();
    const first = new ActionKey({ slot: 'checkout', storage, now: () => now }).current();
    now += 24 * 60 * 60 * 1000 - 1;
    expect(new ActionKey({ slot: 'checkout', storage, now: () => now }).current()).toBe(first);
    now += 1;
    expect(new ActionKey({ slot: 'checkout', storage, now: () => now }).current()).not.toBe(first);
  });

  // The values carry a fresh createdAt, so only the shape check can turn them away.
  it.each<[string, unknown]>([
    ['a short key', 'short'],
    ['a key with a space', 'not a key at all, no'],
    ['a numeric key', 12345678901234567],
  ])('does not adopt %s from storage', (_, stored) => {
    const storage = memory(JSON.stringify({ key: stored, createdAt: 1_000 }));
    const action = new ActionKey({ slot: 'checkout', storage, now: () => 1_500, makeKey: () => 'made-here-0000000001' });
    expect(action.current()).toBe('made-here-0000000001');
  });
});
