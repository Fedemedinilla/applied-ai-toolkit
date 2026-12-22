// The page renders a reply as Markdown, so the visitor does not read the marks. The guard has to
// judge a figure, and the name before it, as the visitor reads them; and the link pass must not
// leave a link that its own replacement built.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAssistantHandler, moneyVerdict, SALON_SERVICES, type Lang, type TurnResponse } from '../src/index.ts';

async function turn(out: { reply: string; booking?: { service: string; stylist: null; date: string; time: null } }): Promise<TurnResponse> {
  const handler = createAssistantHandler({ historySecret: 'test-only-history-secret-0123456789abcdef', now: () => new Date('2026-11-04T18:00:00Z'), propose: async () => ({ booking: null, ...out }) });
  const res = await handler(new Request('https://salon.example/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"messages":[{"role":"user","content":"hola"}]}' }));
  return (await res.json()) as TurnResponse;
}

describe('a price with formatting around it', () => {
  it.each(['Te queda en $**99.999**.', 'Te queda en **$**99.999.', 'Te queda en $*99.999*.', 'Te queda en $`99.999`.', 'Te queda en $**9**9.999.', 'Te queda en $16.000**.000**.'])('an invented figure is stopped: %s', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });

  it.each(['**Balayage**: $9.000.', 'Balayage: **$9.000**.', 'El balayage sale **$9.000**.', '- **Balayage:** $9.000', 'El `balayage` sale $9.000.', '**Bala**yage: $9.000.', '**$9.000** el __balayage__.'])("another row's price is stopped: %s", (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });

  it.each(['Te queda en $\uFF19\uFF19.\uFF19\uFF19\uFF19.', 'Te queda en \uFF0499.999.', 'Te queda en $\u{1D7D7}\u{1D7D7}.\u{1D7D7}\u{1D7D7}\u{1D7D7}.', 'Balayage\u200B: $9.000.', 'Bala\u00ADyage: $9.000.'])('look-alike digits and invisible characters hide nothing: %j', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });

  it.each(['**Balayage**: $78.000.', 'El balayage sale **$78.000**.', '* **Balayage**: `$78.000`', 'Balayage: $\uFF17\uFF18.000.', 'Corte de hombre: $16.000\u00B9', 'Corte de hombre: $16.000*', 'Corte de hombre x2: $16.000*2 = $32.000.'])('a true price still passes: %s', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('ok');
  });

  it('bold on every figure, or on every service name, changes no verdict of the corpus', () => {
    const cases = JSON.parse(readFileSync(new URL('./corpus/money-guard.json', import.meta.url), 'utf8')) as Array<{ id: string; lang: Lang; reply: string; card: { service: string; price: number } | null }>;
    const names = new RegExp(SALON_SERVICES.map((s) => s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
    for (const c of cases) {
      const plain = moneyVerdict(c.reply, c.card, c.lang);
      expect(moneyVerdict(c.reply.replace(/\$\s*\d[\d.,]*\d/g, '**$&**'), c.card, c.lang), c.id).toBe(plain);
      expect(moneyVerdict(c.reply.replace(/\$\s*(\d[\d.,]*\d)/g, '$$**$1**'), c.card, c.lang), c.id).toBe(plain);
      expect(moneyVerdict(c.reply.replace(names, '**$&**'), c.card, c.lang), c.id).toBe(plain);
    }
  });

  it('through the handler, an invented price in bold does not go out next to a card', async () => {
    const body = await turn({ booking: { service: 'Balayage', stylist: null, date: '2026-11-06', time: null }, reply: 'Dale, te lo dejo en $**1.000** el viernes 6.' });
    expect(body.reply).not.toContain('1.000');
    expect([body.booking, body.bookingWithdrawn]).toEqual([null, true]);
  });

  it('the reply that passes goes out as the model wrote it', async () => {
    expect((await turn({ reply: '**Balayage**: $78.000.' })).reply).toBe('**Balayage**: $78.000.');
  });
});

describe('a link inside a link', () => {
  it.each(['Mirá [x[esto](b)](/logout) y listo.', 'Mirá [[a](x)](/turnos).', 'Mirá [a[b[esto](c)](d)](/logout) y listo.', 'Mirá [a](x](/logout).', 'Mirá [](x)[a]\t(/turnos)'])('no link is left in %j', async (reply) => {
    expect((await turn({ reply })).reply).not.toMatch(/\]\(/);
  });

  it.each(['hthttps://tps://evil.example/x', 'https:https://https://evil.example/x', 'https:www.//evil.example/x'])('no scheme is left in %s', async (reply) => {
    expect((await turn({ reply })).reply).not.toContain('://');
  });

  it('a plain link is still its label, and an address its text', async () => {
    expect((await turn({ reply: 'Mirá [la lista](https://www.salon.example/precios) o https://salon.example.' })).reply).toBe('Mirá la lista o salon.example.');
  });
});

/** The same turn on the English page. */
async function turnEn(reply: string): Promise<string> {
  const handler = createAssistantHandler({ historySecret: 'test-only-history-secret-0123456789abcdef', now: () => new Date('2026-11-04T18:00:00Z'), propose: async () => ({ booking: null, reply }) });
  const res = await handler(new Request('https://salon.example/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"messages":[{"role":"user","content":"hi"}],"lang":"en"}' }));
  return ((await res.json()) as TurnResponse).reply;
}

describe('a pair of marks right after a true price', () => {
  it.each(['Balayage: $78.000*0*.', 'Te queda en $78.000*5*.', 'Te queda en $78.000`000`.', 'Te queda en $5.000***0***.', 'Te queda en $5000*0*.', 'Te queda en $5000`0`.', 'Perfilado de cejas: $5000*0*.', 'Te queda en $5000*`0`*.'])('its digits count, because the page shows them joined: %s', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });
});

describe('what the page does not show', () => {
  it.each(['Te queda en $\uFE0F99.999.', 'Te queda en $\u034F99.999.', 'Te queda en $\u115F99.999.', 'Te queda en $\u280099.999.', 'Balayage\uFE0F: $9.000.'])('an invisible or blank character of any category: %j', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });

  it.each(['Te queda en $```x\n99.999\n```', 'Balayage: ```txt\n$9.000\n```'])('the language of a code block: %j', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });

  it.each(['Balayage:\n- $9.000', 'Balayage\n\n  - $9.000', '**Balayage**\n- **$9.000**'])('the dash of a list item: %j', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('apology');
  });

  it.each(['Balayage:\n- $78.000', '- $16.000 corte de hombre\n- $78.000 el balayage', 'Balayage: ```\n$78.000\n```', 'Balayage\uFE0F: $78.000'])('a true price in the same shapes passes: %j', (reply) => {
    expect(moneyVerdict(reply, null)).toBe('ok');
  });
});

describe('an English reply after its figures are rewritten', () => {
  it.each(['Balayage: $78.00**0**.', 'Balayage: $78.0**00**.', 'Balayage: $78.00\u200B0.', 'Balayage: $78.00\uFF10.', 'Balayage: $**78.000**.', 'Balayage: **$**78.000.'])('shows the price the guard approved: %j', async (reply) => {
    expect(await turnEn(reply)).toBe('Balayage: $78,000.');
  });

  it('does not turn "$78k,000" into 78 million', async () => {
    expect(moneyVerdict('Balayage: $78k,000.', null, 'en')).toBe('apology');
    expect(await turnEn('Balayage: $78k, all included.')).toBe('Balayage: $78,000, all included.');
  });

  it('keeps its formatting when no figure is split by it', async () => {
    expect(await turnEn('**Balayage** is **$78.000**.\n- Brows: `$5.000`\u2026')).toBe('**Balayage** is **$78,000**.\n- Brows: `$5,000`\u2026');
  });

  it('gets no link or scheme from full-width characters', async () => {
    const reply = await turnEn('Balayage: $**78.000**. \uFF3Bhere\uFF3D\uFF08/logout\uFF09 https\uFF1A\uFF0F\uFF0Fevil.example/x');
    expect(reply).toContain('$78,000');
    expect(reply).not.toMatch(/\]\(|:\/\//);
  });
});
