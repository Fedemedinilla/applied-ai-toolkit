// The checks on a model reply run on the event loop: while one runs, the process answers nobody
// else. The visitor steers the reply, and the schema sets no maximum length: only the caller's
// max_tokens bounds it. On 2026-12-22 each slow case below took from 3 to 15 s of CPU. The limit
// is on CPU time, not wall time, so a busy machine does not fail it.

import { describe, expect, it } from 'vitest';
import { createAssistantHandler, decide, findServices, moneyToEn, moneyVerdict, plainText, quantityMentioned, SALON_SERVICES, serviceName, type Lang } from '../src/index.ts';

const LIMIT_MS = 1000;

const cpuMs = (since: NodeJS.CpuUsage): number => {
  const { user, system } = process.cpuUsage(since);
  return (user + system) / 1000;
};

function timed<T>(run: () => T): { value: T; ms: number } {
  const start = process.cpuUsage();
  return { value: run(), ms: cpuMs(start) };
}

const names = (count: number, lang: Lang = 'es') => SALON_SERVICES.slice(0, count).map((s) => serviceName(s, lang));
const book = (service: string, lang: Lang = 'es') => decide({ service, stylist: null, date: '2026-11-06', time: null }, '2026-11-04', lang);

describe('a service string that names several rows', () => {
  it.each(['es', 'en'] as const)('eight full names in %s are a question, asked right away', (lang) => {
    const { value, ms } = timed(() => book(names(8, lang).join(' + '), lang));
    expect(value).toMatchObject({ ok: false, reason: 'ambiguous_service' });
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('every row is found, whatever the order, and a part that names nothing refuses them all', () => {
    expect(findServices([...names(4)].reverse().join(', '))).toEqual(SALON_SERVICES.slice(0, 4));
    expect(findServices('Balayage + Color completo + nene').map((s) => s.id)).toEqual(['corte-nene', 'color-full', 'balayage']);
    expect(findServices('Balayage + Color completo + masajes')).toEqual([]);
  });

  it('a long string of filler words and marks around one name takes no time either', () => {
    const { value, ms } = timed(() => book(`Balayage ${'de '.repeat(800)}${'-'.repeat(2400)}x`));
    expect(value).toMatchObject({ ok: false, reason: 'service_not_loaded' });
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});

describe('the address check on a reply', () => {
  const turn = async (reply: string) => {
    const handler = createAssistantHandler({ historySecret: 'test-only-history-secret-0123456789abcdef', now: () => new Date('2026-11-04T18:00:00Z'), propose: async () => ({ booking: null, reply }) });
    const start = process.cpuUsage();
    const res = await handler(new Request('https://salon.example/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"messages":[{"role":"user","content":"hola"}]}' }));
    return { reply: ((await res.json()) as { reply: string }).reply, ms: cpuMs(start) };
  };

  it('a row of 2,000 "@" goes through in no time', async () => {
    const { reply, ms } = await turn('@'.repeat(2000));
    expect(reply).toBe('@'.repeat(2000));
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it.each(['Escribile a carla@salon.example.', 'a@@b.c', '@a@b..c', 'x (carla@salon.example)'])('an address is still replaced: %s', async (reply) => {
    expect((await turn(reply)).reply).toContain('Escribime por acá');
  });

  it.each(['@salon.example', 'carla@salon', 'carla@ salon.example', 'carla@.x', 'a@b.'])('this is still not one: %s', async (reply) => {
    expect((await turn(reply)).reply).toBe(reply);
  });
});

describe('the money guard on a long reply', () => {
  it('a long word and then many loose digits', () => {
    const { ms } = timed(() => moneyVerdict(`${'a'.repeat(800)} -${' 2'.repeat(400)} $1`, null));
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('the words before a digit are still read', () => {
    expect(quantityMentioned('por 3')).toBe(3);
    expect(quantityMentioned('el sábado 3 mechas')).toBe(1);
    expect(quantityMentioned('a las 3 cortes')).toBe(1);
    expect(quantityMentioned('las 3 chicas')).toBe(3);
    expect(quantityMentioned('ambas, a   las   3 cortes')).toBe(2);
  });

  it('many pairs of services, each with a total to check', () => {
    // Twenty of every row on the list, so the sums are as many as the guard can hold.
    const reply = `veinte ${names(SALON_SERVICES.length).join('; ')}; ${'cejas y mechas $10.500.500 '.repeat(75)}`;
    const { value, ms } = timed(() => moneyVerdict(reply, null));
    expect(value).toBe('apology');
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('a long run of dots inside a figure', () => {
    const { value, ms } = timed(() => moneyVerdict(`$${'.'.repeat(40_000)}5`, null));
    expect(value).toBe('apology');
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});

it('a long run of open brackets in the link pass', () => {
  const { value, ms } = timed(() => plainText('['.repeat(60_000)));
  expect(value).toBe('['.repeat(60_000));
  expect(ms).toBeLessThan(LIMIT_MS);
});

describe('the money guard, by the length of the reply', () => {
  it('10,000 loose digits', () => {
    const { value, ms } = timed(() => moneyVerdict(`a${' 2'.repeat(10_000)} $1`, null));
    expect(value).toBe('apology');
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('every price on the list written 200 times, next to a figure no sum reaches', () => {
    const prices = SALON_SERVICES.map((s) => `$${s.price}`).join(' ');
    const { value, ms } = timed(() => moneyVerdict(`${`${prices} `.repeat(200)}$999999999`, null));
    expect(value).toBe('apology');
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('a long run of spaces before a digit hides no hour and no quantity', () => {
    const gap = ' '.repeat(500);
    expect(quantityMentioned(`a${gap}las${gap}3${gap}cortes`)).toBe(1);
    expect(quantityMentioned(`las${gap}3${gap}chicas`)).toBe(3);
  });
});

describe('a long run of dots inside an English figure', () => {
  const figure = `$${'.'.repeat(30_000)}500`;

  it('the guard', () => {
    const { value, ms } = timed(() => moneyVerdict(figure, null, 'en'));
    expect(value).toBe('apology');
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it('the rewriting of its figures', () => {
    const { value, ms } = timed(() => moneyToEn(figure));
    expect(value).toBe('$500');
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});
