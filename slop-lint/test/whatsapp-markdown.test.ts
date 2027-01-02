// WA-01: Markdown that WhatsApp does not format, `**bold**` and `# heading`. The Help Center page on
// formatting (faq.whatsapp.com/539178204879377, read on 2 January 2027) lists what it does format,
// and the last test walks that list. Every name below is fictional.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import type { Genre, Lang } from '../src/types.ts';

const hits = (text: string, lang: Lang = 'es', genre: Genre = 'whatsapp') =>
  lint(text, { lang, genre }).findings.filter((f) => f.ruleId === 'WA-01');

describe('WA-01, Markdown that WhatsApp does not format', () => {
  it('reports double asterisks and a heading, at level 1, and fails the message', () => {
    const text = '## Presupuesto\nTe paso la **propuesta comercial** de marzo';
    expect(hits(text).map((f) => [f.match, f.line, f.level, f.severity])).toEqual([
      ['## ', 1, 1, 'high'],
      ['**propuesta comercial**', 2, 1, 'high'],
    ]);
    expect(lint(text, { lang: 'es', genre: 'whatsapp' }).passesTier1).toBe(false);
    expect(hits('Here is the **March quote**', 'en').map((f) => f.match)).toEqual(['**March quote**']);
  });

  it('reads a heading of any level at the start of any line, and bold anywhere in one', () => {
    for (const marks of ['#', '##', '###', '######']) expect(hits(`Hola\n${marks} Precios`).map((f) => [f.match, f.line]), marks).toEqual([[`${marks} `, 2]]);
    for (const heading of ['## 1. Precios', '## precios']) expect(hits(heading).map((f) => f.match), heading).toEqual(['## ']);
    for (const heading of ['# ¿Qué incluye?', '# ¡Listo!', '# 📦 Envíos', '# Detalles', '# *Precios*']) expect(hits(heading).map((f) => f.match), heading).toEqual(['# ']);
    expect(hits('**Ojo**: **dos** cosas, y ***muy*** caras').map((f) => f.match)).toEqual(['**Ojo**', '**dos**', '***muy***']);
  });

  it('runs in whatsapp only: the other genres have FMT-01', () => {
    for (const genre of ['cover-letter', 'email', 'follow-up', 'doc'] as const) expect(hits('Te paso la **propuesta**', 'es', genre), genre).toEqual([]);
  });

  it('leaves a number sign, a hashtag, a masked number and a power alone', () => {
    const plain = [
      '# 4521 es el pedido',
      '#  4521 es el pedido',
      '# de pedido: 4521',
      '# del pedido: 4521',
      '# De pedido: 4521',
      '# Del pedido: 4521',
      '# pedido 4521',
      '#ofertas de marzo',
      'Escribí en el canal # general',
      '####### Precios',
      'Tarjeta **** **** **** 4521',
      'Mi clave es **** y la otra ****',
      '2 ** 3 da 8 y 4 ** 2 da 16',
      'x**2 + y**2',
      'x2**y** da 8',
      'Van ** sueltos** y **sueltos ** sin cerrar',
      '**a*b**',
      '****cuatro**',
      '**cuatro****',
      '`**kwargs** y nada más',
      'nada más que **kwargs**`',
      'Abre con **esto\ny cierra** abajo',
    ];
    for (const text of plain) expect(hits(text), text).toEqual([]);
  });

  it('leaves everything the Help Center documents alone', () => {
    for (const text of ['_texto_', '*texto*', '~texto~', '```texto```', '* texto\n* texto', '- texto\n- texto', '1. texto\n2. texto', '> texto', '`texto`', '`**kwargs**`', '```**texto**```']) {
      expect(hits(text), text).toEqual([]);
    }
  });

  it('reports the two slop texts of the labelled set that use it, and no human one', () => {
    for (const lang of ['es', 'en'] as const) {
      const set = JSON.parse(readFileSync(new URL(`../fixtures/whatsapp/${lang}.json`, import.meta.url), 'utf8')) as { items: Array<{ id: string; text: string }> };
      expect(set.items.filter((i) => hits(i.text, lang).length > 0).map((i) => i.id)).toEqual([`whatsapp-${lang}-07`]);
    }
  });
});
