// What the form hands to the PDF: no row, date or amount is dropped or let through by mistake.

import { describe, expect, it } from 'vitest';
import { toReceipt, FIELD, type Draft, type DraftItem } from '../src/draft.ts';
import { simpleOrder } from '../src/samples.ts';

const order = simpleOrder('2026-11-04');
const row = (over: Partial<DraftItem>): DraftItem => ({ name: '', detail: '', quantity: '1', unitPrice: '', ...over });
const read = (over: Partial<Draft>) => toReceipt({ ...order, ...over }, [0, 1, 2]);
const errorsOf = (over: Partial<Draft>) => {
  const result = read(over);
  return result.ok ? [] : result.errors;
};

describe('the order behind the PDF', () => {
  it('keeps a row that has only a price, so its money is not left out of the total', () => {
    const result = read({ items: [row({ unitPrice: '500' })] });
    expect(result.ok && result.data.items.map((i) => i.unitPriceCents)).toEqual([50_000]);
  });

  it('asks for the price of a row that has only a detail', () => {
    expect(errorsOf({ items: [row({ detail: 'x6' })] })).toEqual([{ field: FIELD.itemUnitPrice(0), message: 'Falta el precio.' }]);
  });

  it('refuses a negative price and a negative shipping cost', () => {
    expect(errorsOf({ items: [row({ name: 'Maceta', unitPrice: '-500' })] })).toEqual([{ field: FIELD.itemUnitPrice(0), message: 'No puede ser negativo.' }]);
    expect(errorsOf({ shipping: '-500' })).toEqual([{ field: FIELD.shipping, message: 'No puede ser negativo.' }]);
  });

  it('asks for a missing date and carries the delivery date over', () => {
    expect(errorsOf({ issuedOn: '' })).toEqual([{ field: FIELD.issuedOn, message: 'Falta la fecha.' }]);
    const result = read({ deliveryOn: '2026-11-09' });
    expect(result.ok && result.data.deliveryOn).toBe('2026-11-09');
  });
});
