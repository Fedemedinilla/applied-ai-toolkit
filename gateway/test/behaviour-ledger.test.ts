/**
 * What both stores promise the caps, at the edges: where a window starts, what a row without a cost
 * weighs, which price values it, what the Postgres adapter writes and when its reads give up.
 * Every price, id and count is a fixture.
 */
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryStores, createPostgresStores, UsageTotals, type UsageRow, type UsageStore, type UsageWindows } from '../src/index.ts';
import { earlierRow, GLOBAL_CAPS, JOB, PRICES, USER } from './helpers/fake-stores.ts';
import { openDb, seedDb } from './helpers/pg.ts';

let db: PGlite;
beforeAll(async () => {
  db = await openDb();
});
afterAll(async () => {
  await db.close();
});

type Prices = Parameters<typeof seedDb>[1]['prices'];

interface Ledger {
  readonly usage: UsageStore;
  /** Writes a row as if the store's clock read `at`. */
  writeAt(row: UsageRow, at: Date): Promise<void>;
}

const NOW = new Date('2026-10-23T15:00:00Z');

function row(partial: Partial<UsageRow> = {}): UsageRow {
  const { createdAt: _createdAt, ...rest } = earlierRow(partial);
  return rest;
}

const STORES: ReadonlyArray<readonly [string, (prices: Prices) => Promise<Ledger>]> = [
  [
    'memory',
    async (prices) => {
      let at = NOW;
      const { usage } = createMemoryStores({ prices, clock: { now: () => at, monotonicMs: () => 0 } });
      return {
        usage,
        writeAt: async (written, when) => {
          at = when;
          await usage.record(written);
          at = NOW;
        },
      };
    },
  ],
  [
    'postgres',
    async (prices) => {
      const { usage } = await seedDb(db, { prices, tasks: [], globalCaps: GLOBAL_CAPS, accounts: {} });
      return {
        usage,
        writeAt: async (written, when) => {
          await usage.record(written);
          await db.query('update public.llm_usage set created_at = $2 where id = $1', [written.id, when.toISOString()]);
        },
      };
    },
  ],
];

const DAY = new Date('2026-10-23T03:00:00.000Z');
const MONTH = new Date('2026-10-01T03:00:00.000Z');
const WINDOWS: UsageWindows = { dayStart: DAY, monthStart: MONTH, userId: USER, jobId: null };
const before = (date: Date) => new Date(date.getTime() - 1);

describe.each(STORES)('the %s store', (_name, open) => {
  const totals = async (usage: UsageStore, windows: UsageWindows = WINDOWS) => UsageTotals.parse(await usage.totalsForCaps(windows));

  it('counts a row written at the first instant of the day or the month, and none from before it', async () => {
    const { usage, writeAt } = await open(PRICES);
    await writeAt(row({ costUsd: 1 }), before(MONTH));
    await writeAt(row({ costUsd: 2 }), MONTH);
    await writeAt(row({ costUsd: 4 }), before(DAY));
    await writeAt(row({ costUsd: 8 }), DAY);
    // A job that started last month: its row is read for the job, and is not part of this month.
    await writeAt(row({ costUsd: 16, jobId: JOB }), before(MONTH));
    expect(await totals(usage, { ...WINDOWS, jobId: JOB })).toMatchObject({ userDayUsd: 8, monthUsd: 14, jobUsd: 16 });
  });

  it('bounds an unpriced row by every token type it measured, cache writes included', async () => {
    const { usage, writeAt } = await open(PRICES);
    const tokens = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 10_000, cacheWrite5mTokens: 3000, cacheWrite1hTokens: 500 };
    await writeAt(row({ costUsd: null, modelResponded: 'claude-unlisted-1', ...tokens }), NOW);
    // Highest fixture prices: 1000 x 10 + 100 x 50 + 10,000 x 1 (the cache read floor) + 3000 x 12.5 + 500 x 20.
    expect(await totals(usage)).toMatchObject({ userDayUnpriced: 1, userDayBoundUsd: 0.0725, monthBoundUsd: 0.0725 });
  });

  it('bounds a finished row without a cost at the highest price, even when its model has one', async () => {
    const { usage, writeAt } = await open(PRICES);
    // What a priority-tier answer leaves: complete, no cost, a model the table prices.
    await writeAt(row({ costUsd: null, modelResponded: 'claude-sonnet-5-5', inputTokens: 1000, outputTokens: 1000 }), NOW);
    // 1000 x 10 + 1000 x 50, not Sonnet's 1000 x 2 + 1000 x 10.
    expect(await totals(usage)).toMatchObject({ userDayBoundUsd: 0.06 });
  });

  it('bounds with the price in force now: not an older one, a future one or the list price', async () => {
    const price = (validFrom: string, output: number) => ({ model: 'claude-fable-5-1', validFrom, input: 1, output, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2 });
    const { usage, writeAt } = await open([price('2026-01-01T00:00:00Z', 5), price('2026-10-01T00:00:00Z', 25), price('2099-01-01T00:00:00Z', 2)]);
    await writeAt(row({ costUsd: null, modelResponded: 'claude-unlisted-1', outputTokens: 1_000_000 }), NOW);
    const listPrices = [{ model: 'claude-fable-5-1', validFrom: '2026-01-01T00:00:00Z', input: 1, output: 100, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2, source: 'test fixture' }];
    expect(await totals(usage, { ...WINDOWS, listPrices })).toMatchObject({ userDayBoundUsd: 25 });
  });
});

describe('what the Postgres adapter writes', () => {
  const columns = `id, reservation, replaces, user_id as "userId", task, job_id as "jobId", effort::text as effort,
    prompt_version as "promptVersion", model_requested as "modelRequested", model_responded as "modelResponded",
    input_tokens as "inputTokens", output_tokens as "outputTokens", cache_read_tokens as "cacheReadTokens",
    cache_write_5m_tokens as "cacheWrite5mTokens", cache_write_1h_tokens as "cacheWrite1hTokens", thinking_tokens as "thinkingTokens",
    cost_usd::float8 as "costUsd", stop_reason as "stopReason", refusal_category as "refusalCategory", attempts,
    request_id as "requestId", duration_ms as "durationMs", max_tokens as "maxTokens", incomplete,
    estimated_input_tokens as "estimatedInputTokens", error_code as "errorCode"`;
  const attempt = (model: string, kind: 'message' | 'fallback_message') => ({ kind, model, input: 1, output: 2, cacheRead: 3, cacheWrite5m: 4, cacheWrite1h: 5 });

  // Every column of the finished row holds a value of its own, so two swapped columns show.
  it.each<[string, Partial<UsageRow>]>([
    [
      'a finished row',
      {
        jobId: JOB,
        task: 'summary',
        effort: 'high',
        promptVersion: 'summary@7',
        modelRequested: 'claude-fable-5-1',
        modelResponded: 'claude-opus-5-5',
        inputTokens: 11,
        outputTokens: 22,
        cacheReadTokens: 33,
        cacheWrite5mTokens: 44,
        cacheWrite1hTokens: 55,
        thinkingTokens: 7,
        costUsd: 0.001234,
        stopReason: 'refusal',
        refusalCategory: 'cyber',
        attempts: [attempt('claude-fable-5-1', 'message'), attempt('claude-opus-5-5', 'fallback_message')],
        requestId: 'req_fixture_1',
        durationMs: 987,
        maxTokens: 4000,
        errorCode: 'connection',
      },
    ],
    ['a cut row', { costUsd: null, incomplete: true, modelResponded: null, stopReason: null, estimatedInputTokens: 321, errorCode: 'timeout' }],
  ])('keeps every column of %s', async (_name, partial) => {
    const { usage } = await seedDb(db, { prices: PRICES, tasks: [], globalCaps: GLOBAL_CAPS, accounts: {} });
    const written = row(partial);
    await usage.record(written);
    const stored = await db.query(`select ${columns} from public.llm_usage`);
    expect(stored.rows).toEqual([written]);
  });
});

describe('a Postgres read that does not answer', () => {
  const windows: UsageWindows = { dayStart: DAY, monthStart: MONTH, userId: USER, jobId: null };
  const stores = createPostgresStores({ query: () => new Promise<never>(() => {}) });

  it.each<[string, (signal: AbortSignal) => Promise<unknown>]>([
    ['the task config', (signal) => stores.config.taskConfig('triage', signal)],
    ['the global caps', (signal) => stores.config.globalCaps(signal)],
    ['the account caps', (signal) => stores.config.accountCaps(USER, signal)],
    ['the usage totals', (signal) => stores.usage.totalsForCaps(windows, signal)],
  ])('is cut by the signal while it is in flight: %s', async (_name, read) => {
    const controller = new AbortController();
    const reading = read(controller.signal);
    controller.abort(new Error('the deadline'));
    await expect(reading).rejects.toThrow('the deadline');
  });
});
