// What the README promises about money that the corpus phrases do not reach: the parser refuses
// what it cannot store or apply, never adds a figure that did not move, and never invents an
// amount. The last block runs the command line and reads the JSON line the README prints. Every
// sentence is made up.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseAmount } from '../src/index.ts';

const value = (text: string) => parseAmount(text)?.value ?? null;
const reason = (text: string) => parseAmount(text)?.reason ?? null;

describe('refused instead of stored or guessed', () => {
  it.each(['vendi la bici en 200 euros', 'cobre 50 euro', 'vendi la tele en 300 eur', 'pague us$ 200'])(
    'foreign currency: %s',
    (text) => {
      expect(value(text)).toBeNull();
      expect(reason(text)).toBe('foreign_currency');
    },
  );

  it('a discount larger than the bill, instead of a negative amount', () => {
    expect(value('pague 10 mil menos 20 mil de descuento')).toBeNull();
    expect(reason('pague 10 mil menos 20 mil de descuento')).toBe('discount_unclear');
  });

  it.each(['me pagaron 100 mil y me descuentan 10 mil', 'me pagaron 100 mil y me van a descontar 10 mil'])('gross or net: %s', (text) => {
    expect(reason(text)).toBe('net_or_gross');
  });

  it('a price per kilo for a number of kilos that was not said', () => {
    expect(reason('compre kilos de jamon a 18 mil el kilo')).toBe('unit_or_total');
  });
});

describe('a word that also signals doubt, next to one figure only', () => {
  it.each(['gaste 20 mil en facturas entre semana', 'pague 20 mil pero carisimo', 'pague 20 mil sin interes'])('%s is 20000', (text) => {
    expect(value(text)).toBe(20_000);
  });

  it('"por todo" prices the lot, so nothing is asked', () => {
    expect(value('vendi 5 tortas a 8000 por todo')).toBe(8_000);
  });
});

describe('figures that are not part of the movement', () => {
  it.each([
    'pague 30 mil y me falta 20 mil',
    'pague 30 mil y faltan 20 mil',
    'pague 30 mil y aun adeuda 20 mil',
    'pague 30 mil y resta 20 mil',
    'pague 30 mil y debia 20 mil',
  ])('money still owed is not added: %s', (text) => {
    expect(value(text)).toBe(30_000);
  });

  it.each(['anticipo', 'adelanto', 'resto'])('a part of the total is not added: 40 mil de %s', (word) => {
    expect(value(`cobre 120 mil, 40 mil de ${word}`)).toBe(120_000);
  });

  it.each(['dni 30111222', 'cbu 123456', 'cuit 20301112223', 'telefono 41234567'])('a reference number is not added: %s', (ref) => {
    expect(value(`pague 30 mil y el ${ref}`)).toBe(30_000);
  });
});

describe('amounts to the cent, and the words around them', () => {
  it('rounds a multiplication to cents', () => {
    expect(value('compre 3 kilos a 1.234,10 el kilo')).toBe(3702.3);
  });

  it('"y media" after the unit adds a half', () => {
    expect(value('compre 2 docenas y media de facturas a 2 mil la docena')).toBe(5_000);
  });

  it('finds the instalment behind two adjectives, "cuotas fijas mensuales de"', () => {
    expect(value('lo pague en 3 cuotas fijas mensuales de 40 mil')).toBe(120_000);
  });

  it('a total built on "y pico" is a floor too', () => {
    expect(parseAmount('compre 3 bolsas a 30 lucas y pico cada una')).toMatchObject({ value: 90_000, approximate: true });
    expect(parseAmount('pague 5 mil y pico de luz y 3 mil de gas')).toMatchObject({ value: 8_000, approximate: true });
    expect(reason('pague 1 millon y pico 200 mil')).toBe('open_remainder');
  });
});

describe('sentences with no amount', () => {
  it.each(['vendi una de las mesas', 'compre uno de esos', 'vendi una mesa'])('"%s" is not 1 peso', (text) => {
    expect(parseAmount(text)).toBeNull();
  });

  it('a lone figure before another word is money only after a money verb and from 100 up', () => {
    expect(value('gaste 100 ayer')).toBe(100);
    expect(parseAmount('gaste 99 ayer')).toBeNull();
    expect(parseAmount('gaste ayer 3500 nafta')).toBeNull();
    expect(parseAmount('3500 nafta')).toBeNull();
    // Up to 10000 the figure reads as a count; above it, as money.
    expect(parseAmount('gaste ayer 10000 nafta')).toBeNull();
    expect(value('gaste ayer 10001 nafta')).toBe(10_001);
  });
});

describe('the command line', () => {
  const cli = fileURLToPath(new URL('../cli.ts', import.meta.url));
  const run = (sentence: string): unknown =>
    JSON.parse(execFileSync(process.execPath, [cli, sentence], { input: '', encoding: 'utf8' }));

  it('prints the README example whole', () => {
    expect(run('vendí 3 docenas a 12 mil la docena')).toEqual({
      input: 'vendí 3 docenas a 12 mil la docena',
      value: 36_000,
      ambiguous: false,
      reason: null,
      approximate: false,
      quantity: 3,
      unitPrice: 12_000,
      literal: '3 x 12 mil',
      source: 'computed',
      spans: [
        { start: 6, end: 7, text: '3', role: 'quantity' },
        { start: 18, end: 24, text: '12 mil', role: 'unit_price' },
      ],
    });
  });

  it('says when the figure is a floor', () => {
    expect(run('gasté 30 y pico de lucas')).toMatchObject({ value: 30_000, approximate: true });
  });
});
