// Each limit at its last accepted value and one past it, and the two promises that depend on where
// the code runs: the locale that the fonts cannot print, and dates in a zone behind UTC.

import { afterEach, describe, expect, it } from 'vitest';
import { buildReceipt, MAX_CENTS, ReceiptInputError } from '../src/index.ts';
import { order } from './helpers/fixtures.ts';
import { record } from './helpers/record.ts';

const one = (patch: object) => order({ items: [{ name: 'Maceta', quantity: 1, unitPriceCents: 1, ...patch }] });

describe('the limits', () => {
  it('refuses a grand total above the largest amount, and accepts one equal to it', async () => {
    const atLimit = { items: [{ name: 'Lote', quantity: 1, unitPriceCents: MAX_CENTS - 1 }] };
    const { drawn } = await record(() => buildReceipt(order({ ...atLimit, shippingCents: 1 })));
    expect(drawn.map((d) => d.text)).toContain('$99.999.999.999,99');
    await expect(buildReceipt(order({ ...atLimit, shippingCents: 2 }))).rejects.toMatchObject({ code: 'amount_too_large', field: 'shippingCents' });
  });

  it.each([0.001, 1_000_000])('accepts the quantity %d', async (quantity) => {
    await expect(buildReceipt(one({ quantity }))).resolves.toMatchObject({ pageCount: 1 });
  });

  it('accepts maxNameLines 1, and clips the name to one line', async () => {
    const { warnings } = await buildReceipt(one({ name: 'Maceta muy grande '.repeat(20) }), { maxNameLines: 1 });
    expect(warnings).toEqual([{ code: 'text_clipped', field: 'items[0].name' }]);
  });
});

describe('a locale whose dates the fonts cannot print', () => {
  it('is refused, instead of printing a date with letters missing', async () => {
    // bg-BG ends a date with "г.", a Cyrillic letter.
    const failure = await buildReceipt(order(), { locale: 'bg-BG' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ReceiptInputError);
    expect(failure).toMatchObject({ code: 'invalid_option', field: 'locale' });
  });
});

describe('dates on a machine behind UTC', () => {
  const zone = process.env['TZ'];
  afterEach(() => {
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  });

  it('prints the day that was given', async () => {
    process.env['TZ'] = 'America/Argentina/Buenos_Aires';
    // Without this the test would pass on a machine where the zone did not change.
    expect(new Date(Date.UTC(2026, 10, 4)).getDate()).toBe(3);
    const { drawn } = await record(() => buildReceipt(order({ issuedOn: '2026-11-04', deliveryOn: '2026-11-06' })));
    expect(drawn.map((d) => d.text)).toEqual(expect.arrayContaining(['Fecha: 04/11/2026', 'Entrega: 06/11/2026']));
  });
});
