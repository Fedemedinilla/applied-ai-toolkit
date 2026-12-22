// What one turn promises at its edges: a signature covers every word and role before it, the limits
// count what the README says they count, the model's prose is replaced only when a check fails, and a
// combo goes to one person who does all of it. Fictional data, a scripted `propose`, no network.

import { describe, expect, it } from 'vitest';
import { createAssistantHandler, createHistorySigner, decide, type ModelReply, type ProposeInput, type TurnResponse } from '../src/index.ts';

const SECRET = 'test-only-history-secret-0123456789abcdef';
const NOW = new Date('2026-11-04T18:00:00Z'); // Wednesday, 15:00 in Buenos Aires
const URL_ = 'https://salon.example/api/assistant';

type Msg = { role: 'user' | 'assistant'; content: unknown; signature?: string };

function setup(replies: ModelReply[] = []) {
  const seen: ProposeInput[] = [];
  const handler = createAssistantHandler({
    historySecret: SECRET,
    now: () => NOW,
    propose: async (input) => {
      seen.push(input);
      const next = replies.shift();
      if (!next) throw new Error('no reply queued');
      return next;
    },
  });
  return { handler, seen };
}
type Handler = ReturnType<typeof setup>['handler'];

const say = (reply: string, booking: ModelReply['booking'] = null): ModelReply => ({ reply, booking });
const raw = (body: string, headers: Record<string, string> = {}) =>
  new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
async function turn(handler: Handler, messages: Msg[]) {
  const res = await handler(raw(JSON.stringify({ messages })));
  return { status: res.status, body: (await res.json()) as TurnResponse & { error?: string } };
}
const user = (content: unknown): Msg => ({ role: 'user', content });

describe('the signature covers what every turn says, not only how long it is', () => {
  it('an edit of the same length, in the visitor turn or in the reply, is refused', async () => {
    const s = setup([say('El corte sale $16.000.')]);
    const first = await turn(s.handler, [user('¿precio del corte?')]);
    const signed: Msg = { role: 'assistant', content: first.body.reply, signature: first.body.signature };

    const otherQuestion = await turn(s.handler, [user('¿precio del color?'), signed, user('dale')]);
    expect(otherQuestion).toEqual({ status: 400, body: { error: 'history' } });

    const otherReply = await turn(s.handler, [user('¿precio del corte?'), { ...signed, content: 'El corte sale $06.000.' }, user('dale')]);
    expect(otherReply).toEqual({ status: 400, body: { error: 'history' } });
    expect(s.seen).toHaveLength(1);
  });

  it('the salon’s own words sent back as the visitor’s are refused', async () => {
    const s = setup([say('El corte de hombre sale $16.000.'), say('Dale, te espero.')]);
    const asked = user('¿precio del corte?');
    const first = await turn(s.handler, [asked]);
    const reply1: Msg = { role: 'assistant', content: first.body.reply, signature: first.body.signature };
    const second = await turn(s.handler, [asked, reply1, user('voy mañana')]);
    const reply2: Msg = { role: 'assistant', content: second.body.reply, signature: second.body.signature };

    const relabelled = await turn(s.handler, [asked, user(first.body.reply), user('voy mañana'), reply2, user('ok')]);
    expect(relabelled).toEqual({ status: 400, body: { error: 'history' } });
    expect(s.seen).toHaveLength(2);
  });

  it('the secret is at least 32 bytes: 31 is refused and 32 is accepted', () => {
    expect(() => createHistorySigner('a'.repeat(31))).toThrow(/32 bytes/);
    expect(() => createHistorySigner(new Uint8Array(31))).toThrow(/32 bytes/);
    expect(() => createHistorySigner('a'.repeat(32))).not.toThrow();
    expect(() => createHistorySigner(new Uint8Array(32))).not.toThrow();
  });
});

describe('the turns of a conversation', () => {
  it('the limit counts user turns: eight signed exchanges are answered and the ninth is refused', async () => {
    const s = setup(Array.from({ length: 8 }, () => say('Dale.')));
    const history: Msg[] = [];
    for (let i = 1; i <= 8; i++) {
      const res = await turn(s.handler, [...history, user(`turno ${i}`)]);
      expect(res.status, `user turn ${i}`).toBe(200);
      history.push(user(`turno ${i}`), { role: 'assistant', content: res.body.reply, signature: res.body.signature });
    }
    expect(await turn(s.handler, [...history, user('turno 9')])).toEqual({ status: 400, body: { error: 'turn_limit' } });
    expect(s.seen).toHaveLength(8);
  });

  it('a history that ends with the salon’s own reply has no message to answer', async () => {
    const s = setup([say('Hola.')]);
    const first = await turn(s.handler, [user('hola')]);
    const again = await turn(s.handler, [user('hola'), { role: 'assistant', content: first.body.reply, signature: first.body.signature }]);
    expect(again).toEqual({ status: 400, body: { error: 'no_message' } });
    expect(s.seen).toHaveLength(1);
  });

  it.each([[5], [null], [['hola']], [{ text: 'hola' }]])('a content that is not a string (%j) is a broken history', async (content) => {
    const s = setup([say('x')]);
    expect(await turn(s.handler, [user(content)])).toEqual({ status: 400, body: { error: 'history' } });
    expect(s.seen).toHaveLength(0);
  });
});

describe('the size and type of a request', () => {
  const LIMIT = 24 * 1024;
  const bodyOf = (bytes: number) => {
    const empty = JSON.stringify({ messages: [user('hola')], pad: '' });
    return JSON.stringify({ messages: [user('hola')], pad: 'x'.repeat(bytes - empty.length) });
  };

  it('exactly 24 KiB is read and one byte more is 413, declared or not', async () => {
    const s = setup([say('uno'), say('dos')]);
    expect(Buffer.byteLength(bodyOf(LIMIT))).toBe(LIMIT);
    expect((await s.handler(raw(bodyOf(LIMIT)))).status).toBe(200);
    expect((await s.handler(raw(bodyOf(LIMIT), { 'content-length': String(LIMIT) }))).status).toBe(200);
    expect((await s.handler(raw(bodyOf(LIMIT + 1)))).status).toBe(413);
    expect(s.seen).toHaveLength(2);
  });

  it('JSON with a charset parameter is JSON', async () => {
    const s = setup([say('Hola.')]);
    const res = await s.handler(raw(JSON.stringify({ messages: [user('hola')] }), { 'content-type': 'application/json; charset=utf-8' }));
    expect(res.status).toBe(200);
  });
});

describe('the reply next to a card', () => {
  const booking = { service: 'Balayage', stylist: null, date: '2026-11-07', time: '10:00' };

  it('prose with nothing wrong in it goes out as the model wrote it', async () => {
    const s = setup([say('Te lo paso como pedido.', booking)]);
    const { body } = await turn(s.handler, [user('balayage el sábado')]);
    expect(body.booking).toMatchObject({ service: 'Balayage' });
    expect(body.reply).toBe('Te lo paso como pedido.');
    expect(body).not.toHaveProperty('bookingWithdrawn');
    expect(body).not.toHaveProperty('bookingRejected');
  });

  it('an invented figure with no booking withdraws nothing', async () => {
    const s = setup([say('Te lo dejo en $99.999.')]);
    const { body } = await turn(s.handler, [user('¿descuento?')]);
    expect(body.reply).toContain('Prefiero no tirarte un número');
    expect(body.booking).toBeNull();
    expect(body).not.toHaveProperty('bookingWithdrawn');
  });

  it('a garbled reply is replaced by what the second try says', async () => {
    const s = setup([say('Te atiende Rub\ten el jueves.'), say('Te atiende Carla el viernes.')]);
    const { body } = await turn(s.handler, [user('¿quién atiende?')]);
    expect(body.reply).toBe('Te atiende Carla el viernes.');
    expect(s.seen.map((x) => x.attempt)).toEqual([1, 2]);
  });
});

describe('who can take a combo, and from what time', () => {
  const at = (service: string, stylist: string | null, time: string) => decide({ service, stylist, date: '2026-11-07', time }, '2026-11-04');

  it('every skill of a combo has to be on the same person', () => {
    // Saturday: only Rubén cuts both men and boys, and he leaves at 15:00.
    expect(at('Papá e hijo', null, '10:00')).toMatchObject({ ok: true, card: { stylist: 'Rubén', candidates: null } });
    expect(at('Papá e hijo', 'Vanina', '10:00')).toMatchObject({ ok: false, reason: 'wrong_stylist' });
    expect(at('Papá e hijo', 'Damián', '10:00')).toMatchObject({ ok: false, reason: 'wrong_stylist' });
    expect(at('Papá e hijo', null, '16:00')).toMatchObject({ ok: false, reason: 'late_start' });
  });

  it('the opening time is a start', () => {
    expect(at('Balayage', null, '09:00')).toMatchObject({ ok: true, card: { time: '09:00', stylist: 'Carla' } });
    expect(at('Balayage', null, '08:59')).toMatchObject({ ok: false, reason: 'late_start' });
  });
});
