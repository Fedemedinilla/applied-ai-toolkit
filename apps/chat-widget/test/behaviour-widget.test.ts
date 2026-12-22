// Holds the promises the README makes for the public endpoints and the panel: a count that fails
// refuses, the default limits and spending caps are the ones in its table, a turn is recorded with
// its tokens and cost, no message reaches a log line, and an unknown email costs a login the same
// work as a wrong password. Fictional tenants, addresses and messages; the model is the fake API.

import { describe, expect, it, vi } from 'vitest';

// scrypt is passed through unchanged; the calls are only recorded, to see the work a login costs.
const scryptRuns = vi.hoisted(() => [] as number[]);
vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>();
  return {
    ...real,
    scrypt: (...args: Parameters<typeof real.scrypt>) => {
      scryptRuns.push((args[3] as unknown as { N: number }).N);
      return real.scrypt(...args);
    },
  };
});

import { createRateLimiter, forwardedFor } from '../server/guards.ts';
import { streamed } from './fake-anthropic.ts';
import { ADMIN, BAKERY, BASE, breakStore, chat, FAST_SCRYPT, setup, WORKSHOP, type Setup } from './setup.ts';

const json = async (response: Response): Promise<Record<string, unknown>> => (await response.json()) as Record<string, unknown>;
const WORKSHOP_CHAT = { tenant: WORKSHOP.tenantId, origin: 'https://taller-rueda.example' };
const SESSION = '33333333-3333-4333-8333-333333333333';
const replies = (n: number) => Array.from({ length: n }, () => streamed('Ok.'));

async function addTurns(s: Setup, n: number, at: Date): Promise<void> {
  for (let i = 0; i < n; i += 1) await s.store.reserveTurn({ id: `seed-${i}`, tenantId: BAKERY.tenantId, sessionId: SESSION, at });
}

describe('fail-closed counts', () => {
  for (const [name, badCall] of [['burst', 1], ['month', 2]] as const) {
    for (const value of [null, '0', Number.NaN, -1]) {
      it(`answers 503 with no model call when only the ${name} count is ${String(value)}`, async () => {
        const s = setup({ replies: replies(1) });
        let calls = 0;
        const real = s.store.countTurnsSince.bind(s.store);
        Object.defineProperty(s.store, 'countTurnsSince', {
          value: async (tenant: string, since: Date) => ((calls += 1) === badCall ? value : real(tenant, since)),
        });
        const response = await s.app(chat());
        expect([response.status, await json(response)]).toEqual([503, { error: 'unavailable' }]);
        expect(s.api.requests).toHaveLength(0);
      });
    }
  }
});

describe('the default limits', () => {
  it('takes a visitor message of 1,000 characters and refuses 1,001', async () => {
    const s = setup({ replies: replies(1) });
    expect((await s.app(chat({ messages: [{ role: 'user', content: 'a'.repeat(1000) }] }))).status).toBe(200);
    expect((await s.app(chat({ messages: [{ role: 'user', content: 'a'.repeat(1001) }] }))).status).toBe(400);
  });

  it('allows 8 turns per tenant in a minute and calls the ninth busy', async () => {
    const s = setup({ replies: replies(9) });
    const statuses: number[] = [];
    for (let i = 0; i < 8; i += 1) statuses.push((await s.app(chat({ ip: `192.0.2.${i + 1}` }))).status);
    expect(statuses).toEqual(Array.from({ length: 8 }, () => 200));
    const ninth = await s.app(chat({ ip: '192.0.2.200' }));
    expect([ninth.status, await json(ninth)]).toEqual([429, { error: 'busy' }]);
  });

  it('answers busy, not monthly_limit, to turns that arrive together over the burst', async () => {
    const s = setup({ limits: { tenantBurstTurns: 2 }, replies: replies(4) });
    const responses = await Promise.all([1, 2, 3, 4].map((i) => s.app(chat({ ip: `192.0.2.${i}` }))));
    for (const response of responses) expect([response.status, await json(response)]).toEqual([429, { error: 'busy' }]);
  });

  it('allows 1,500 turns per tenant in a month and refuses the next', async () => {
    const s = setup({ replies: replies(2) });
    await addTurns(s, 1499, new Date(s.clock.now.getTime() - 3_600_000));
    expect((await s.app(chat())).status).toBe(200);
    const next = await s.app(chat());
    expect([next.status, await json(next)]).toEqual([429, { error: 'monthly_limit' }]);
  });

  it('allows 6 turns per address in a minute, across tenants', async () => {
    const s = setup({ replies: replies(7) });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await s.app(chat(i % 2 === 0 ? {} : WORKSHOP_CHAT))).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429]);
  });

  it('allows 5 owner logins per address in a minute', async () => {
    const s = setup();
    const login = (): Request =>
      new Request(`${BASE}/panel/api/login`, { method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@shop.example', password: 'x' }) });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await s.app(login())).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('gives a store call 2 s before it refuses', async () => {
    const s = setup({ replies: replies(1) });
    breakStore(s.store, 'getPlan', 'hang');
    vi.useFakeTimers();
    try {
      let status: number | null = null;
      const pending = s.app(chat()).then((response) => (status = response.status));
      await vi.advanceTimersByTimeAsync(1999);
      expect(status).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps a tenant at US$0.50 a day', async () => {
    // 150,000 input tokens at US$2 per million: US$0.30 a turn. The second one still fits.
    const turn = streamed('Ok.', { input_tokens: 150_000, output_tokens: 10 });
    const s = setup({ replies: [turn, turn, turn] });
    expect((await s.app(chat())).status).toBe(200);
    expect((await s.app(chat())).status).toBe(200);
    const third = await s.app(chat());
    expect([third.status, await json(third)]).toEqual([429, { error: 'spend_limit' }]);
    expect(s.api.requests).toHaveLength(2);
  });

  it('caps the whole deploy at US$10 a month, whoever spent it', async () => {
    // 5,100,000 input tokens at US$2 per million: US$10.20, all on one tenant.
    const s = setup({ replies: [streamed('Ok.', { input_tokens: 5_100_000, output_tokens: 10 }), streamed('Ok.')] });
    expect((await s.app(chat())).status).toBe(200);
    const other = await s.app(chat(WORKSHOP_CHAT));
    expect([other.status, await json(other)]).toEqual([429, { error: 'spend_limit' }]);
    expect(s.api.requests).toHaveLength(1);
  });
});

describe('the turn row and the log', () => {
  it('records every input token, cached ones included, and the cost', async () => {
    const usage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 500, cache_creation_input_tokens: 200 };
    const s = setup({ replies: [streamed('Ok.', usage)] });
    expect((await s.app(chat())).status).toBe(200);
    const outcome = [...s.store.turns.values()][0]?.outcome as { inputTokens: number; outputTokens: number; costUsd: number };
    expect([outcome.inputTokens, outcome.outputTokens]).toEqual([1700, 100]);
    // US$ per million: 2 input, 10 output, 0.2 cache read, 2.5 cache write.
    expect(outcome.costUsd).toBeCloseTo((1000 * 2 + 100 * 10 + 500 * 0.2 + 200 * 2.5) / 1e6, 10);
  });

  it('answers 502 no_answer, never an empty reply, when the model writes only blanks', async () => {
    const s = setup({ replies: [streamed('  \n ')] });
    const response = await s.app(chat());
    expect([response.status, await json(response)]).toEqual([502, { error: 'no_answer' }]);
  });

  it('never writes the message into a log line', async () => {
    const marker = 'mi clave es zanahoria-42';
    const run = async (s: Setup): Promise<void> => {
      await s.app(chat({ messages: [{ role: 'user', content: marker }] }));
      expect(s.logged.length).toBeGreaterThan(0);
      expect(JSON.stringify(s.logged)).not.toContain('zanahoria');
    };
    await run(setup({ replies: [streamed('', { input_tokens: 9, output_tokens: 1 }, 'refusal')] }));
    for (const method of ['getPlan', 'countTurnsSince', 'reserveTurn', 'finishTurn'] as const) {
      const s = setup({ replies: replies(1) });
      breakStore(s.store, method, 'throw');
      await run(s);
    }
  });
});

describe('what reaches the model about the tenant', () => {
  const tenantBlock = async (tonePreset: string): Promise<string> => {
    const s = setup({ replies: replies(1) });
    s.store.putTenant({ ...BAKERY, botName: 'Horno Luna', tonePreset, tone: 'Tratá de usted.', faq: 'P: ¿Hay estacionamiento?\nR: Sí, atrás.' });
    expect((await s.app(chat())).status).toBe(200);
    return (s.api.requests[0]?.body['system'] as Array<{ text: string }>)[1]?.text ?? '';
  };

  it('carries the name, the tone notes and the FAQ, each inside its tag', async () => {
    const block = await tenantBlock('formal');
    expect(block).toMatch(/<business_name>\s*Horno Luna\s*<\/business_name>/u);
    expect(block).toMatch(/<tone_notes>\s*Tratá de usted\.\s*<\/tone_notes>/u);
    expect(block).toMatch(/<faq>\s*P: ¿Hay estacionamiento\?\nR: Sí, atrás\.\s*<\/faq>/u);
  });

  it('changes with the tone the owner picks', async () => {
    const blocks = [await tenantBlock('friendly'), await tenantBlock('formal'), await tenantBlock('direct')];
    expect(new Set(blocks).size).toBe(3);
  });
});

describe('who sends a request', () => {
  it('counts an IPv6 line as one, also when an address in it ends like a mapped IPv4', async () => {
    // The host part is the visitor's to choose: `ffff:c000:2xx` must not become an address of its own.
    const s = setup({ limits: { ipTurns: 2 }, replies: replies(3) });
    const statuses: number[] = [];
    for (const last of ['201', '202', '203']) statuses.push((await s.app(chat({ ip: `2001:db8:1:2:3:ffff:c000:${last}` }))).status);
    expect(statuses).toEqual([200, 200, 429]);
  });

  it('keeps the address used most recently when the limiter is full', () => {
    const limiter = createRateLimiter(2, 60_000, () => 0, 2);
    limiter.allow('a');
    limiter.allow('b');
    limiter.allow('a'); // 'a' is now at its limit and the most recent
    limiter.allow('c'); // evicts 'b', the least recent
    expect(limiter.atLimit('a')).toBe(true);
  });

  it('holds at most 5,000 addresses by default', () => {
    const limiter = createRateLimiter(1, 60_000, () => 0);
    for (let i = 0; i < 5100; i += 1) limiter.allow(`key-${i}`);
    expect(limiter.size).toBe(5000);
  });

  it('behind a proxy counts by the first X-Forwarded-For hop, not by the last', async () => {
    const s = setup({ ip: forwardedFor, limits: { ipTurns: 1 }, replies: replies(2) });
    const from = (hops: string): Request => {
      const request = chat();
      request.headers.set('x-forwarded-for', hops);
      return request;
    };
    expect((await s.app(from('192.0.2.1, 198.51.100.7'))).status).toBe(200);
    expect((await s.app(from('192.0.2.1, 198.51.100.8'))).status).toBe(429);
    expect((await s.app(from('192.0.2.2, 198.51.100.7'))).status).toBe(200);
  });
});

describe('the panel', () => {
  const headers = { origin: BASE, 'content-type': 'application/json' };
  const post = (path: string, body: unknown, extra: Record<string, string> = {}): Request =>
    new Request(`${BASE}/panel/api/${path}`, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });

  async function invite(s: Setup): Promise<string> {
    const basic = { authorization: `Basic ${Buffer.from(`ops:${ADMIN}`).toString('base64')}` };
    const response = await s.app(post('admin/invite', { tenantId: 'vivero-nuevo', email: 'owner@vivero-nuevo.example', allowedDomains: ['vivero-nuevo.example'] }, basic));
    return ((await response.json()) as { inviteUrl: string }).inviteUrl.split('#invite=')[1] ?? '';
  }

  it('takes an owner password of 10 characters and refuses 9', async () => {
    const s = setup();
    const token = await invite(s);
    expect((await s.app(post('invite/accept', { token, password: '123456789' }))).status).toBe(400);
    expect((await s.app(post('invite/accept', { token, password: '1234567890' }))).status).toBe(200);
  });

  it('reads with the session cookie alone: a browser sends no Origin on a same-origin GET', async () => {
    const s = setup();
    const accepted = await s.app(post('invite/accept', { token: await invite(s), password: 'una clave larga de prueba' }));
    const cookie = (accepted.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const me = await s.app(new Request(`${BASE}/panel/api/me`, { headers: { cookie } }));
    expect(me.status).toBe(200);
    expect((await json(me))['tenantId']).toBe('vivero-nuevo');
  });

  it('clears the session cookie on logout', async () => {
    const s = setup();
    const response = await s.app(post('logout', {}));
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/^__Host-cw_session=;.*Max-Age=0/u);
  });

  it('spends on an unknown email the same scrypt run as on a wrong password', async () => {
    const s = setup();
    await s.app(post('invite/accept', { token: await invite(s), password: 'una clave larga de prueba' }));
    const login = async (email: string): Promise<number[]> => {
      scryptRuns.length = 0;
      expect((await s.app(post('login', { email, password: 'no es esta' }))).status).toBe(401);
      return [...scryptRuns];
    };
    const wrongPassword = await login('owner@vivero-nuevo.example');
    expect(wrongPassword).toEqual([FAST_SCRYPT.N]);
    await login('first-miss@vivero-nuevo.example'); // makes the dummy hash, once
    expect(await login('nobody@vivero-nuevo.example')).toEqual(wrongPassword);
  });
});
