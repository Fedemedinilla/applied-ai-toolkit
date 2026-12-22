// The database refuses what the README says it refuses, and accepts everything up to that limit: the
// last value each limit allows still goes in, a NULL version or customer writes nothing, and another
// customer's order is never shown, however old it is.
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOrdersClient, type PlaceRequest } from '../src/index.ts';
import { confirm, count, edit, key, onHand, openDb, orderOf, place, resetDb, seedProducts } from './helpers/db.ts';
import { FakePostgrest } from './helpers/fake-postgrest.ts';

let db: PGlite;
let fake: FakePostgrest;
let widgetA: number;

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
  [widgetA] = await seedProducts(db, [{ name: 'Widget A', priceCents: 450, onHand: 10 }]);
});

const client = () => createOrdersClient({ url: 'https://db.example.test/rest/v1', fetch: fake.fetch });
const request = (change: Partial<PlaceRequest> = {}): PlaceRequest => ({
  key: key(),
  customerId: 'shop-1',
  lines: [{ productId: widgetA, quantity: 1 }],
  ...change,
});

describe('the limits, at the last value that is accepted', () => {
  it.each([16, 64])('places an order under a key of %i characters', async (length) => {
    expect(await client().placeOrder(request({ key: 'k'.repeat(length) }))).toMatchObject({ kind: 'placed' });
  });

  it('places an order for a customer of 64 characters and sends none for 65', async () => {
    expect(await client().placeOrder(request({ customerId: 'c'.repeat(64) }))).toMatchObject({ kind: 'placed' });
    expect(await client().placeOrder(request({ customerId: 'c'.repeat(65) }))).toMatchObject({ reason: 'invalid_request', requests: 0 });
  });

  it('takes 200 lines to the database and sends none for 201', async () => {
    // The products do not exist: `unavailable` is the answer of a list that passed validation.
    const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ productId: 1000 + i, quantity: 1 }));
    expect(await client().placeOrder(request({ lines: lines(200) }))).toMatchObject({ reason: 'unavailable', requests: 1 });
    expect(await client().placeOrder(request({ lines: lines(201) }))).toMatchObject({ reason: 'invalid_request', requests: 0 });
  });

  it('takes a quantity of 9999 and sends none for 10000', async () => {
    expect(await client().placeOrder(request({ lines: [{ productId: widgetA, quantity: 9999 }] }))).toMatchObject({ kind: 'placed' });
    expect(await client().placeOrder(request({ lines: [{ productId: widgetA, quantity: 10_000 }] }))).toMatchObject({
      reason: 'invalid_request',
      requests: 0,
    });
  });

  it('confirms an order that takes exactly the stock on hand', async () => {
    const id = orderOf(await place(db, key(), 'shop-1', [{ product_id: widgetA, quantity: 10 }])).id;
    expect(await confirm(db, id, 1, key())).toMatchObject({ outcome: 'confirmed' });
    expect(await onHand(db, widgetA)).toBe(0);
  });
});

describe('a NULL version is not a way around the version check', () => {
  it('raises 22023 from confirm_order and edit_order and writes nothing', async () => {
    const id = orderOf(await place(db, key(), 'shop-1', [{ product_id: widgetA, quantity: 2 }])).id;
    await edit(db, id, 1, [{ product_id: widgetA, quantity: 3 }]);
    await expect(confirm(db, id, null as never, key())).rejects.toMatchObject({ code: '22023' });
    await expect(edit(db, id, null as never, [{ product_id: widgetA, quantity: 9 }])).rejects.toMatchObject({ code: '22023' });
    expect(await onHand(db, widgetA)).toBe(10);
    const r = await db.query<{ status: string; version: number; total_cents: number }>('select status, version, total_cents from orders');
    expect(r.rows).toEqual([{ status: 'pending', version: 2, total_cents: 1350 }]);
  });
});

describe('place_order and the customer', () => {
  it.each<[string, string | null]>([
    ['a NULL customer', null],
    ['an empty customer', ''],
    ['a customer of 65 characters', 'c'.repeat(65)],
  ])('raises 22023 for %s and writes nothing', async (_, customer) => {
    await expect(place(db, key(), customer as string, [{ product_id: widgetA, quantity: 1 }])).rejects.toMatchObject({ code: '22023' });
    expect(await count(db, 'orders')).toBe(0);
  });

  it.each([
    ['older than the window', "update orders set created_at = now() - interval '61 minutes'"],
    ['already confirmed', "update orders set status = 'confirmed', confirm_key = 'confirm-key-000000001', confirmed_at = now()"],
  ])("never shows another customer's order that is %s", async (_, change) => {
    const k = key();
    await place(db, k, 'shop-1', [{ product_id: widgetA, quantity: 1 }]);
    await db.exec(change);
    expect(await place(db, k, 'shop-2', [{ product_id: widgetA, quantity: 1 }])).toEqual({ outcome: 'key_taken' });
  });
});
