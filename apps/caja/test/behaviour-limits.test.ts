// Promises of the README that are about money, stored data and the edges of the server, each at its
// limit. All data is fictional, nothing goes to the network and no real timer is waited on.

import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAmount } from '../../../amount-parser/src/index.ts';
import { toCsv } from '../src/csv.ts';
import { readSentence, resolve, type Row } from '../src/entry.ts';
import { undoLast } from '../src/ledger.ts';
import { askModel, modelAvailable, type ApiFetch } from '../src/model-mode.ts';
import { questionFor, type Question } from '../src/questions.ts';
import { loadRows, STORAGE_KEY, type KeyValue } from '../src/storage.ts';
import { createHandler } from '../server/handler.ts';
import { createCajaModel } from '../server/model.ts';
import { fakeAnthropic, message, type Usage } from './fake-anthropic.ts';

const good: Row = {
  id: 'a',
  at: '2026-11-04T12:00:00.000Z',
  kind: 'income',
  amount: 36000,
  category: 'Ventas',
  keyword: null,
  sentence: 'vendí 3 docenas a 12 mil la docena',
  literal: '3 x 12 mil',
  approximate: false,
};

const ctx = { now: new Date('2026-11-04T13:30:00Z'), id: 'r1' };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('amounts the till refuses', () => {
  const tooBig = 'Ese monto es demasiado grande para una caja. Revisá la frase.';

  it('takes exactly 1e11 and refuses one peso more, read or typed', () => {
    expect(readSentence('100000000000')).toMatchObject({ status: 'ready', amount: 1e11 });
    expect(readSentence('100000000001')).toMatchObject({ status: 'invalid', message: tooBig });
    const asking = readSentence('vendí el sillón en un palo y pico');
    expect(resolve(asking, { type: 'typed', text: '100000000001' }, ctx)).toEqual({ ok: false, message: tooBig });
  });

  it('does not let a typed answer save a sentence that was refused', () => {
    expect(resolve(readSentence('gasté 0 pesos'), { type: 'typed', text: '5000' }, ctx)).toMatchObject({ ok: false });
  });

  it('ignores a category from the other side of the book', () => {
    const saved = resolve(readSentence('pagué la luz 45 lucas'), { type: 'as_read' }, { ...ctx, category: { category: 'Ventas', keyword: null } });
    expect(saved).toMatchObject({ ok: true, row: { kind: 'expense', category: 'Servicios', keyword: 'luz' } });
  });
});

describe('the figures on the buttons', () => {
  const ask = (text: string): Question => {
    const parsed = parseAmount(text);
    if (!parsed?.ambiguous) throw new Error(`expected an ambiguous parse: ${text}`);
    return questionFor(text, parsed);
  };

  it.each([
    ['compré 3 cosas por 90 mil más iva', [90000, 108900]],
    ['pagué 2 mil de flete y 50 mil de harina con 10% de descuento', [45000, 50000]],
    // "1 mil" does not lend its scale to "800": $800.000 would be past the top of the range.
    ['entre 800 y 1 mil', [800, 1000]],
    // More taken off than was paid: no button with a figure below zero.
    ['me pagaron 5 mil y me descontaron 8 mil de comisión', []],
  ])('%s -> %j', (text, amounts) => {
    expect(ask(text).options.map((o) => o.amount)).toEqual(amounts);
  });
});

describe('undo', () => {
  it('removes the newest row when it is neither first nor the only candidate', () => {
    const row = (id: string, hour: number): Row => ({ ...good, id, at: `2026-11-04T${String(hour).padStart(2, '0')}:00:00.000Z` });
    for (const order of [[row('a', 8), row('new', 18), row('b', 9)], [row('a', 8), row('b', 9), row('new', 18)]]) {
      const { rows, removed } = undoLast(order);
      expect(removed?.id).toBe('new');
      expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    }
  });
});

describe('every stored row is validated', () => {
  const load = (raw: string): ReturnType<typeof loadRows> => {
    const data = new Map([[STORAGE_KEY, raw]]);
    const store: KeyValue = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    return loadRows(store, 't');
  };

  it.each([
    ['a kind that is neither side', { kind: 'transfer' }],
    ['a zero amount', { amount: 0 }],
    ['an id that is not text', { id: 7 }],
    ['a sentence that is not text', { sentence: 7 }],
    ['a calculation that is not text', { literal: null }],
    ['an "approximate" that is not a boolean', { approximate: 'no' }],
    ['a keyword that is not text', { keyword: 3 }],
  ])('leaves out a row with %s', (_name, bad) => {
    expect(load(JSON.stringify([good, { ...good, ...bad }]))).toMatchObject({ rows: [good], dropped: 1 });
  });

  it('leaves out an amount that JSON reads as Infinity', () => {
    const huge = JSON.stringify(good).replace('36000', '1e999');
    expect(load(`[${JSON.stringify(good)},${huge}]`)).toMatchObject({ rows: [good], dropped: 1 });
  });
});

describe('the CSV export', () => {
  it('writes oldest first whatever order the rows come in', () => {
    const on = (day: number, sentence: string): Row => ({ ...good, id: sentence, at: new Date(2026, 10, day, 12).toISOString(), sentence });
    const lines = toCsv([on(4, 'dos'), on(5, 'tres'), on(3, 'uno')]).trimEnd().split('\r\n').slice(1);
    expect(lines.map((l) => l.split(',')[5])).toEqual(['uno', 'dos', 'tres']);
  });

  it('keeps a calculation with a decimal comma in its own cell', () => {
    const saved = resolve(readSentence('vendí 1500,50'), { type: 'as_read' }, ctx);
    if (!saved.ok) throw new Error(saved.message);
    expect(toCsv([saved.row])).toContain(',1500.5,Ventas,"vendí 1500,50","1500,50",no\r\n');
  });
});

describe('the page does not trust the endpoint', () => {
  const body = { sentence: 'pagué la luz 45 lucas', today: '2026-11-04', timezone: 'UTC' };
  const reading = { kind: 'expense', category: 'Servicios', dateStated: false, date: null, amount: 45000, reason: 'x' };
  const replying = (status: number, payload: unknown): ApiFetch => async () => new Response(JSON.stringify(payload), { status });

  it.each([
    ['reason', 5],
    ['reason', undefined],
    ['date', 20261103],
    ['category', 7],
  ])('a reading whose %s is %j is a bad response', async (field, value) => {
    const answer = await askModel(replying(200, { reading: { ...reading, [field]: value } }), body);
    expect(answer).toEqual({ ok: false, error: 'bad_response' });
  });

  it.each([
    [200, { ok: true }, true],
    [503, { ok: true }, false],
    [200, {}, false],
    [200, { ok: 'true' }, false],
  ])('health %i %j shows the switch: %s', async (status, payload, shown) => {
    expect(await modelAvailable(replying(status, payload))).toBe(shown);
  });

  /** An endpoint that never answers and only gives up when the request is aborted. */
  const silent: ApiFetch = (_input, init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));

  it('waits for a reading past the 15 s the server has, and gives up at 20 s', async () => {
    vi.useFakeTimers();
    let answer: unknown;
    void askModel(silent, body).then((a) => (answer = a));
    await vi.advanceTimersByTimeAsync(16_000);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(4000);
    expect(answer).toEqual({ ok: false, error: 'network' });
  });

  it('gives up on the health check after 3 s', async () => {
    vi.useFakeTimers();
    let answer: unknown;
    void modelAvailable(silent).then((a) => (answer = a));
    await vi.advanceTimersByTimeAsync(3000);
    expect(answer).toBe(false);
  });
});

describe('the server', () => {
  const ZONE = 'America/Argentina/Buenos_Aires';
  const form = { kind: 'expense', category: 'Servicios', dateStated: false, date: null, amount: 45000, reason: 'x' };

  function server(usages: readonly Usage[]) {
    let now = new Date('2026-11-04T13:30:00Z');
    const api = fakeAnthropic(usages.map((u) => message(form, u)));
    const { gateway } = createCajaModel({ apiKey: 'sk-fake', fetch: api.fetch, clock: { now: () => now, monotonicMs: () => 0 }, log: () => undefined });
    const handler = createHandler({ gateway, now: () => now });
    const post = async (over: Record<string, unknown> = {}): Promise<number> => {
      const res = await handler(
        new Request('http://caja.test/api/extract', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sentence: 'pagué la luz 45 lucas', today: '2026-11-04', timezone: 'UTC', ...over }),
        }),
      );
      return res.status;
    };
    return { api, post, at: (iso: string) => (now = new Date(iso)) };
  }

  const small = { input_tokens: 900, output_tokens: 120 };
  /** Output tokens at US$10 per million. */
  const costing = (usd: number): Usage => ({ input_tokens: 0, output_tokens: usd * 100_000 });

  it.each([
    [1.99, 200],
    [2, 503],
  ])('caps the month at two dollars: with %s spent, the next call answers %i', async (spent, status) => {
    const { post } = server([costing(spent), small]);
    expect(await post()).toBe(200);
    expect(await post()).toBe(status);
  });

  it('counts the month from midnight in Buenos Aires', async () => {
    const { post, at } = server([costing(2.1), small]);
    at('2026-10-31T23:00:00Z'); // 31 October, 20:00 in Buenos Aires
    expect(await post({ today: '2026-10-31' })).toBe(200);
    at('2026-11-01T01:00:00Z'); // November in UTC, still 31 October in the shop
    expect(await post({ today: '2026-11-01' })).toBe(503);
    at('2026-11-01T03:30:00Z'); // 1 November in the shop
    expect(await post({ today: '2026-11-01' })).toBe(200);
  });

  it('asks claude-sonnet-5-5 at low effort', async () => {
    const { post, api } = server([small]);
    await post();
    expect(api.requests[0]?.body).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 2000, output_config: { effort: 'low' } });
  });

  it('takes a sentence of 200 characters and refuses 201 without a call', async () => {
    const { post, api } = server([small]);
    expect(await post({ sentence: 'a'.repeat(200) })).toBe(200);
    expect(await post({ sentence: 'a'.repeat(201) })).toBe(400);
    expect(api.requests).toHaveLength(1);
  });

  it('refuses a device two days behind, as it does one two days ahead', async () => {
    const { post, api } = server([]);
    expect(await post({ today: '2026-11-02', timezone: ZONE })).toBe(400);
    expect(api.requests).toHaveLength(0);
  });
});

describe('dev-server.ts', () => {
  it('serves through the Host check, so a rebound name never reaches the handler', async () => {
    type Listener = (req: unknown, res: unknown) => void;
    let listener: Listener | undefined;
    vi.doMock('node:http', () => ({
      createServer: (l: Listener) => {
        listener = l;
        return { listen: () => undefined };
      },
    }));
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    await import('../server/dev-server.ts');
    vi.doUnmock('node:http');

    const health = (host: string): Promise<number> =>
      new Promise((done) => {
        const req = Object.assign(Readable.from([]), { method: 'GET', url: '/api/health', headers: { host } });
        const res = { statusCode: 0, setHeader: () => undefined, end: () => done(res.statusCode) };
        listener?.(req, res);
      });

    expect(await health('evil.example:8787')).toBe(403);
    // With no key the handler answers, and reports model mode off.
    expect(await health('localhost:8787')).toBe(503);
  });
});

describe('the service worker (sw.ts)', () => {
  const SCOPE = 'https://shop.test/caja/';

  it('precaches past the HTTP cache, deletes only its own old caches and leaves /api/ alone', async () => {
    const listeners = new Map<string, (event: Record<string, unknown>) => void>();
    const added: Request[] = [];
    const deleted: string[] = [];
    let names: string[] = [];
    const stored = new Map<string, Response>();
    const cache = {
      addAll: async (requests: Request[]) => void added.push(...requests),
      match: async (request: { url: string }) => stored.get(request.url)?.clone(),
      put: async () => undefined,
    };
    const fetched: string[] = [];
    vi.stubGlobal('__CAJA_PRECACHE__', ['index.html', 'assets/app-1.js']);
    vi.stubGlobal('__CAJA_VERSION__', 'v2');
    vi.stubGlobal('self', {
      registration: { scope: SCOPE },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
      addEventListener: (type: string, listener: (event: Record<string, unknown>) => void) => void listeners.set(type, listener),
    });
    vi.stubGlobal('caches', { open: async () => cache, keys: async () => names, delete: async (name: string) => void deleted.push(name) });
    vi.stubGlobal('fetch', async (request: { url: string }) => {
      fetched.push(request.url);
      return new Response('net');
    });

    await import('../src/sw.ts');
    const { cacheName } = await import('../src/sw-core.ts');

    const run = async (type: string): Promise<void> => {
      let done: Promise<unknown> = Promise.resolve();
      listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    };

    await run('install');
    expect(added.map((r) => [r.url, r.cache])).toEqual([
      [`${SCOPE}index.html`, 'reload'],
      [`${SCOPE}assets/app-1.js`, 'reload'],
    ]);

    const old = cacheName(SCOPE, 'v1');
    names = [old, cacheName(SCOPE, 'v2'), cacheName('https://shop.test/preview/', 'v1'), 'another-app'];
    await run('activate');
    expect(deleted).toEqual([old]);

    const request = async (path: string, mode = 'cors', method = 'GET'): Promise<string | null> => {
      let answer: Promise<Response> | null = null;
      listeners.get('fetch')?.({ request: { url: `${SCOPE}${path}`, method, mode }, respondWith: (r: Promise<Response>) => (answer = r) });
      return answer === null ? null : (await (answer as Promise<Response>)).text();
    };
    stored.set(`${SCOPE}assets/app-1.js`, new Response('cached'));
    stored.set(`${SCOPE}index.html`, new Response('cached'));
    expect(await request('api/health')).toBeNull();
    expect(await request('api/extract', 'cors', 'POST')).toBeNull();
    expect(await request('assets/app-1.js')).toBe('cached');
    expect(fetched).toEqual([]);
    expect(await request('index.html', 'navigate')).toBe('net');
  });
});
