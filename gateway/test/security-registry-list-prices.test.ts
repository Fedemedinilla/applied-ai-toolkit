/**
 * LLM06:2026 Unbounded Consumption, after security-unpriced-registered-model.test.ts. A registered
 * model with no price in force counts in the caps at no less than its list price. That list price
 * has to come from the gateway's own registry. Here a model is registered only through
 * createGateway({ models }), as the README's "Register a model" example does, and the stores are
 * built without a registry. Its price is above every built-in entry's, so the built-in list
 * prices alone would count it at a fraction of what it costs. `claude-example-7` and every price
 * here are fixtures.
 */
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { UsageTotals } from '../src/config.ts';
import { createGateway, type GatewayDeps, type GatewayRequest, type NoticeEvent } from '../src/gateway.ts';
import { createMemoryStores } from '../src/memory-store.ts';
import { createModelRegistry } from '../src/models.ts';
import { systemClock, type LogData, type UsageRow, type UsageStore } from '../src/ports.ts';
import { fakeApi, fakeMessage, fakeUsage, jsonResponse, textBlock } from './helpers/fake-claude.ts';
import { earlierRow, GLOBAL_CAPS, NO_OWN_CAPS, PRICES, USER } from './helpers/fake-stores.ts';
import { openDb, seedDb } from './helpers/pg.ts';

/** List price 100/500 per million: ten times fable-5-1's 10/50, the highest built-in entry. */
const EXPENSIVE = {
  id: 'claude-example-7',
  maxOutputTokens: 8_000,
  price: { validFrom: '2026-10-01T00:00:00Z', input: 100, output: 500, cacheRead: 10, cacheWrite5m: 125, cacheWrite1h: 200, source: 'test fixture' },
  surface: {
    thinking: 'off_by_default',
    samplingParams: 'accepted',
    forcedToolChoice: 'accepted',
    assistantPrefill: 'rejected',
    efforts: ['low', 'medium'],
    serverFallback: 'none',
    structuredOutputs: true,
  },
} as const;
const MODELS = createModelRegistry([EXPENSIVE]);

/** 1000 input and 1000 output tokens at the list price: 1000 x 100 + 1000 x 500 per million. */
const AT_LIST_PRICE = (1000 * EXPENSIVE.price.input + 1000 * EXPENSIVE.price.output) / 1_000_000;

/** Only Sonnet's fixture price (2/10) is loaded; the expensive model's never is. */
const SONNET_ONLY = PRICES.filter((p) => p.model === 'claude-sonnet-5-5');

const REQUEST = {
  task: 'eval-run',
  userId: USER,
  promptVersion: 'eval@1',
  maxTokens: 1000,
  system: ['Fictional instructions'],
  messages: [{ role: 'user', content: 'Fictional case' }],
  config: { model: EXPENSIVE.id, effort: 'low' },
} satisfies GatewayRequest<(typeof MODELS.ids)[number]>;
const answer = () => jsonResponse(fakeMessage({ model: EXPENSIVE.id, content: [textBlock('"ok"')], usage: fakeUsage({ input_tokens: 1000, output_tokens: 1000 }) }));

/** A closed row of the expensive model, without a cost: what a call to it leaves in the ledger. */
function unpricedRow(): UsageRow {
  const { createdAt: _createdAt, ...rest } = earlierRow({ costUsd: null, modelRequested: EXPENSIVE.id, modelResponded: EXPENSIVE.id, inputTokens: 1000, outputTokens: 1000 });
  return rest;
}

/** A Sonnet reservation, to read the totals through reserve. */
function reservationRow(): UsageRow {
  const { createdAt: _createdAt, ...rest } = earlierRow({ reservation: true, modelResponded: null, costUsd: null, stopReason: null, durationMs: null, incomplete: true, estimatedInputTokens: 10, maxTokens: 10 });
  return rest;
}

type Stores = Pick<GatewayDeps, 'config' | 'usage' | 'prices'> & { readonly usage: UsageStore & Required<Pick<UsageStore, 'reserve'>> };

let db: PGlite;
beforeAll(async () => {
  db = await openDb();
});
afterAll(async () => {
  await db.close();
});

const STORES: ReadonlyArray<readonly [string, () => Promise<Stores>]> = [
  ['memory', async () => createMemoryStores({ globalCaps: { ...GLOBAL_CAPS }, accounts: { [USER]: { ...NO_OWN_CAPS } }, prices: SONNET_ONLY })],
  ['postgres', async () => seedDb(db, { prices: SONNET_ONLY, tasks: [], globalCaps: GLOBAL_CAPS, accounts: { [USER]: NO_OWN_CAPS } })],
];

describe.each(STORES)('a model registered only with the gateway, over %s stores built without a registry', (_name, open) => {
  it('enters the caps at no less than its list price', async () => {
    const stores = await open();
    const api = fakeApi([answer, answer]);
    const notices: Array<{ readonly event: NoticeEvent; readonly data: LogData }> = [];
    const gateway = createGateway({
      client: api.client,
      clock: systemClock,
      ...stores,
      models: MODELS,
      notices: { log: (event, data) => void notices.push({ event, data }) },
      failures: { log: () => undefined },
      timeZone: 'UTC',
      timeoutMs: 60_000,
    });

    const first = await gateway.structured(z.string(), REQUEST);
    expect(first.meta.costUsd).toBeNull();
    // The second call reads the totals with the first call's row in them, and logs the bound it read.
    await gateway.structured(z.string(), REQUEST);
    const read = notices.find((notice) => notice.event === 'unpriced_calls_in_window');
    // At the built-in list prices alone: 1000 x 10 + 1000 x 50 = 0.06, a tenth of the list cost.
    expect(read?.data.userDayBoundUsd).toBeGreaterThanOrEqual(AT_LIST_PRICE);
  });

  it('a store reads the list prices that come with the windows, on totals and on reserve', async () => {
    const { usage } = await open();
    await usage.record(unpricedRow());
    const hourAgo = new Date(Date.now() - 3_600_000);
    // What the gateway passes: its registry's list prices, with the cap windows.
    const windows = { dayStart: hourAgo, monthStart: hourAgo, userId: USER, jobId: null, listPrices: MODELS.priceRows() };
    expect(UsageTotals.parse(await usage.totalsForCaps(windows)).userDayBoundUsd).toBeGreaterThanOrEqual(AT_LIST_PRICE);
    expect(UsageTotals.parse(await usage.reserve(reservationRow(), windows)).userDayBoundUsd).toBeGreaterThanOrEqual(AT_LIST_PRICE);
  });
});
