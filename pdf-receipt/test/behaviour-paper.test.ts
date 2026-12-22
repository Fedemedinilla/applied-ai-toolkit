// What a person reads on the delivery note: every column and label, the right name for a balance,
// no more party lines than promised, and no text printed over another or below the footer zone.
// Read from the drawText calls (helpers/record.ts).

import { describe, expect, it } from 'vitest';
import { buildReceipt, type ReceiptData, type ReceiptOptions, type ReceiptWarning } from '../src/index.ts';
import { items, order } from './helpers/fixtures.ts';
import { solidPng } from './helpers/png.ts';
import { record, type Drawn } from './helpers/record.ts';

const A4_RIGHT = 595.28 - 48;
/** Nothing but the footer is drawn below this line (README, "Layout"). */
const FOOTER_ZONE = 100;
const HEADS = ['Producto', 'Detalle', 'Cant.', 'P. unit.', 'Subtotal'];

async function paper(data: ReceiptData, options: ReceiptOptions = {}) {
  const { result, drawn } = await record(() => buildReceipt(data, options));
  return { drawn, texts: drawn.map((d) => d.text), warnings: result.warnings, pages: result.pageCount };
}

const beside = (drawn: readonly Drawn[], label: string): string[] => {
  const at = drawn.find((d) => d.text === label);
  return drawn.filter((d) => d !== at && d.page === at?.page && d.y === at?.y).map((d) => d.text);
};

/** Pairs of texts whose boxes cross: same page, baselines closer than the smaller type, ranges that meet. */
function overlaps(drawn: readonly Drawn[]): string[] {
  const out: string[] = [];
  drawn.forEach((a, i) => {
    for (const b of drawn.slice(i + 1)) {
      if (a.page !== b.page || Math.abs(a.y - b.y) >= Math.min(a.size, b.size) * 0.9) continue;
      if (a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5) out.push(`${a.text} / ${b.text}`);
    }
  });
  return out;
}

describe('the columns and labels', () => {
  it('heads the five columns on every page that holds rows, and on no page of notes alone', async () => {
    const { drawn, pages } = await paper(order({ items: items(60), notes: Array.from({ length: 90 }, (_, i) => `Nota ${i}`).join('\n') }));
    const withRows = new Set(drawn.filter((d) => d.text.startsWith('Maceta ')).map((d) => d.page));
    expect(withRows.size).toBeGreaterThan(1);
    expect(pages).toBeGreaterThan(withRows.size);
    for (let p = 0; p < pages; p++) {
      const heads = drawn.filter((d) => d.page === p && HEADS.includes(d.text)).map((d) => d.text);
      expect(heads, `page ${p + 1}`).toEqual(withRows.has(p) ? HEADS : []);
    }
  });

  it('prints the detail of each item on its row', async () => {
    const { drawn } = await paper(order());
    expect(beside(drawn, 'Maceta de barro')).toContain('x6');
    expect(beside(drawn, 'Tierra fértil')).toContain('50 l');
  });

  it('names the shipping line', async () => {
    const { drawn } = await paper(order({ shippingCents: 800_000 }));
    expect(beside(drawn, 'Envío')).toEqual(['$8.000']);
  });

  it('calls a debt a previous balance, never a credit', async () => {
    const { drawn, texts } = await paper(order({ previousBalanceCents: 300_000 }));
    expect(beside(drawn, 'Saldo anterior')).toEqual(['$3.000']);
    expect(texts).not.toContain('Saldo a favor');
  });
});

describe('party lines and the footer', () => {
  it('draws the first four party lines and no more', async () => {
    const { texts } = await paper(order({ customer: { name: 'C', lines: ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'] } }));
    expect(texts.filter((t) => ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'].includes(t))).toEqual(['uno', 'dos', 'tres', 'cuatro']);
  });

  it('says nothing was omitted or dropped when nothing was', async () => {
    const lines = ['uno', 'dos', 'tres', 'cuatro'];
    const { warnings } = await paper(order({ shop: { name: 'V', lines }, customer: { name: 'C', lines }, notes: 'regar poco', footer: 'Gracias' }));
    expect(warnings).toEqual([]);
  });

  it('a null footer prints nothing', async () => {
    const { texts } = await paper(order({ footer: null }));
    expect(texts.filter((t) => t.includes('null'))).toEqual([]);
  });

  it('reports a footer that had to be clipped', async () => {
    const { warnings } = await paper(order({ footer: 'Gracias por su compra. '.repeat(20) }));
    expect(warnings).toEqual<ReceiptWarning[]>([{ code: 'text_clipped', field: 'footer' }]);
  });
});

describe('the layout', () => {
  const full = order({
    shop: { name: 'Vivero Ejemplo', lines: ['Calle 1', 'Calle 2', 'Calle 3', 'Calle 4'] },
    customer: { name: 'Jardín de Prueba', lines: ['Pasaje 1', 'Pasaje 2', 'Pasaje 3', 'Pasaje 4'] },
    items: items(45).map((item, i) => (i % 5 === 0 ? { ...item, name: `${item.name} ${'con nombre largo '.repeat(8)}` } : item)),
    shippingCents: 100,
    previousBalanceCents: -100,
    notes: 'nota larga '.repeat(400),
    footer: 'Gracias por su compra',
  });

  it.each([
    ['without a logo', undefined],
    ['with a tall logo', solidPng(40, 40, [31, 95, 91, 255])],
  ])('prints no text over another, on any page, %s', async (_name, logo) => {
    const { drawn, pages } = await paper(full, { logo });
    expect(pages).toBeGreaterThan(2);
    expect(overlaps(drawn)).toEqual([]);
  });

  it.each(['shop', 'customer'] as const)('reads the %s block from the top down, name first', async (who) => {
    const { drawn } = await paper(full);
    const wanted = [full[who].name, ...(full[who].lines ?? [])];
    const block = wanted.map((text) => drawn.find((d) => d.page === 0 && d.text === text)?.y ?? Number.NaN);
    expect(block).toEqual([...block].sort((a, b) => b - a));
    expect(new Set(block).size).toBe(wanted.length);
  });

  it('keeps the totals block above the footer zone, however many rows come before it', async () => {
    // The customer's lines move the table down in steps of 15 points and the rows in steps of 24,
    // so together the block is tried at many heights near the foot of the page.
    for (let extra = 0; extra <= 4; extra++) {
      const customer = { name: 'C', lines: Array.from({ length: extra }, (_, i) => `linea ${i}`) };
      for (let n = 12; n <= 30; n++) {
        const { drawn } = await paper(order({ customer, items: items(n), shippingCents: 100, previousBalanceCents: 100 }));
        const footer = (d: Drawn) => d.text === 'Vivero Ejemplo' || d.text.startsWith('Página ');
        const low = drawn.filter((d) => d.y < FOOTER_ZONE && !footer(d)).map((d) => d.text);
        expect(low, `${n} rows, ${extra} customer lines`).toEqual([]);
      }
    }
  });

  it('wraps notes with no space in them inside the right margin', async () => {
    const { drawn } = await paper(order({ notes: 'x'.repeat(2_000) }));
    const lines = drawn.filter((d) => d.text.startsWith('xxx'));
    expect(lines.length).toBeGreaterThan(3);
    for (const d of lines) expect(d.x + d.width).toBeLessThanOrEqual(A4_RIGHT);
  });
});
