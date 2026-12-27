// Hand-written cases kept from the source project, outside the corpus.
//
// HAND_CASES: the 39 cases of the parser's own test table, identical in both source versions. Each
// regression group names the audit that found it; every one of those silently returned a wrong
// number before it was fixed. Each row expects one of the three answers: a number, 'ask'
// (ambiguous, with a reason) or 'none' (no amount in the sentence).
//
// RED_TEAM: fourteen phrases a red-team session used to break an earlier copy of the parser, with
// what that copy returned. The rule they enforce: a correct number or a question, never a confident
// wrong number.
//
// CURRENCY_BEFORE_MARKER: a currency word between the price and its per-unit or total marker. Found
// on the site's copy of the parser on 2026-11-30 and fixed there first.
//
// HOURS: an hour of the day beside an amount. Found by the tests audit of 2026-12-22: the hour was
// added to the money.

import { describe, expect, it } from 'vitest';
import { parseAmount } from '../src/index.ts';

type Expected = number | 'ask' | 'none';

const HAND_CASES: Array<[string, Expected]> = [
  // Ordinary
  ['gasté 20 mil en la verdulería', 20_000],
  ['20k de nafta', 20_000],
  ['pagué $3.500 de luz', 3_500],
  ['1.234,56 de comisión', 1_234.56],
  ['20,50', 20.5],
  ['4500 pesos de fiambre', 4_500],
  ['gasté 20 en la verdulería', 20],

  // Slang
  ['dos lucas de café', 2_000],
  ['2 palos de alquiler', 2_000_000],
  ['una gamba de propina', 100],
  ['veinte mil de harina', 20_000],
  ['dos mil quinientos de fletes', 2_500],
  ['un millón doscientos mil', 1_200_000],

  // Money coming in reads the same way: the parser does not care about direction
  ['cobré 90 mil de un trabajo', 90_000],
  ['entraron $145.500 de la caja', 145_500],

  // Counted goods with a per-unit marker: the code does the multiplication
  ['vendí 5 tortas a 8000 cada una', 40_000],
  ['compré 3 docenas de facturas a 12 mil la docena', 36_000],
  ['pagué 5 mil de luz y 3 mil de gas', 8_000],

  // Sentences a native speaker cannot resolve either
  ['vendí 5 tortas a 8000', 'ask'],
  ['3 kg de harina a 4500 pesos', 'ask'],
  ['entre 20 y 25 mil de flete', 'ask'],

  // First audit
  ['vendi 2 mil empanadas a 1200 cada una', 2_400_000], // the count carried a scale word
  ['pague la tele 300 mil en 3 cuotas', 300_000], // names the total, not the instalment
  ['pague 100 mil menos 20 mil de descuento', 80_000], // a discount in pesos, not percent
  ['pague 50 mil por la mercaderia con 10 por ciento de descuento', 'ask'], // an earlier "por" hid it

  // Second audit
  ['compre 2,5 kilos de carne a 12 mil el kilo', 30_000], // a count may be fractional
  ['compre 2 kilos y medio de carne a 12 mil el kilo', 30_000], // the half sits after the noun
  ['cargue 25,5 litros de nafta a 1200 el litro', 30_600],
  ['pague la mitad de la deuda, 80 mil', 80_000], // "mitad de" something else
  ['me pagaron mil millones', 1_000_000_000], // a bigger scale multiplies
  ['vendi 10001 facturas a 300 cada una', 3_000_300], // a count over ten thousand

  // Money in the sentence that never moved: what the customer handed over, what is still owed,
  // what is left in the till
  ['vendi 12 empanadas a 1500 c/u y me pagaron con 20 mil', 18_000],
  ['gaste 30 mil en harina y todavia debo 50 mil', 30_000],
  ['pague 15 mil de nafta y me quedan 2 mil en la caja', 15_000],

  // Numbers that are not money
  ['el 15 gasté 20 mil', 20_000],
  ['12 docenas de huevos por 48 mil', 48_000],

  // Controls: if any of these returns a number, the parser is inventing money
  ['pagué la luz', 'none'],
  ['', 'none'],
  ['no me acuerdo cuánto', 'none'],
];

interface RedTeamCase {
  phrase: string;
  /** What the earlier copy returned. */
  before: string;
  expected: Exclude<Expected, 'none'>;
}

const RED_TEAM: RedTeamCase[] = [
  // "y pico" and "un par": the scale word was left on its own and returned the scale alone.
  { phrase: 'se me fueron 30 y pico de lucas en el chino', before: 'returned 1000', expected: 30_000 },
  { phrase: 'me salió 40 y pico de lucas el service', before: 'returned 1000', expected: 40_000 },
  { phrase: 'el arreglo me salió un par de lucas', before: 'returned 1000', expected: 2_000 },

  // Two amounts in one sentence: the second was dropped.
  { phrase: 'pagué la luz 45 mil, el gas 12 mil', before: 'dropped the 12 mil', expected: 57_000 },

  // Foreign currency: stored as pesos, an error of about a thousand times.
  { phrase: 'vendí la camioneta en 20 mil dólares', before: 'stored as pesos', expected: 'ask' },
  { phrase: 'pagué 15 mil dólares de la máquina nueva', before: 'stored as pesos', expected: 'ask' },

  // Instalments: the value of ONE instalment came back as the total.
  { phrase: 'compré el horno en 18 cuotas fijas de 40 mil', before: 'returned 40000', expected: 720_000 },
  { phrase: 'el proveedor me lo financia en 4 pagos de 90 mil', before: 'returned 90000', expected: 360_000 },
  { phrase: 'me lo dieron en 3 cuotas de 20 mil más un anticipo de 50 mil', before: 'lost the down payment', expected: 110_000 },

  // Tax: returned without asking a number that depended on a decision.
  { phrase: 'el proveedor me cobró 200 mil más el 21 de IVA', before: 'returned 200000 without asking', expected: 'ask' },

  // Discount: dropped.
  { phrase: 'gasté 80 mil menos el 20%', before: 'dropped the discount', expected: 64_000 },

  // Range: picked the low end without a flag.
  { phrase: 'el gasista me pidió de 80 mil a 100 mil', before: 'picked the low end', expected: 'ask' },

  // Context figure: stored the reference figure instead of the movement.
  { phrase: 'de los 80 mil me devolvieron 20 mil', before: 'stored the context figure', expected: 20_000 },

  // Unit or total, the genuine ambiguity.
  { phrase: 'me devolvieron 3 remeras de 12 mil', before: 'returned 12000 without asking', expected: 'ask' },
];

// The marker was looked for on the word right after the figure, found "pesos" there, and the
// sentence asked a question it already answered: "a 50 cada una" worked, "a 50 pesos cada una" asked.
const CURRENCY_BEFORE_MARKER: Array<[string, Expected]> = [
  ['7 cajas de leche a 50 pesos cada una', 350],
  ['vendí 3 tortas a 8 mil pesos c/u', 24_000],
  ['compré 4 kilos de queso a 9000 pesos el kilo', 36_000],
  ['vendí 6 alfajores a 500 mangos cada uno', 3_000],
  ['vendí 5 tortas a 8000 pesos en total', 8_000],
  ['compré 3 docenas de empanadas a 1500 pesos la unidad', 54_000], // the dozens open into units
  ['compré 2 docenas de facturas a 3000 pesos la docena', 6_000],
  // Controls: with no marker after the currency word, the count and the price still ask.
  ['vendí 5 tortas a 8000 pesos', 'ask'],
  // The marker's own noun is not the count: "el kilo" names what the price is for, not how much was
  // bought. Without "pesos" these already asked; with it, the marker moved one word and was counted.
  ['compré jamón a 18 mil pesos el kilo', 'ask'],
  ['compré jamón a 18 mil pesos el kilo y medio', 'ask'],
];

// "de 8 a 12" is a shift and "las 9" is a time of day. The hour used to be added to the amount.
const HOURS: Array<[string, Expected]> = [
  ['trabajé de 8 a 12 y cobré 40 mil', 40_000], // returned 40012
  ['trabajé de 9 a 18, cobré 40 mil', 40_000], // returned 40018
  ['atendí de 8 a 12 y gasté 5 mil en nafta', 5_000], // returned 5012
  ['trabajé de ocho a doce y cobré 40 mil', 40_000],
  ['trabajé de 22 a 6 y cobré 40 mil', 40_000], // the night shift ends on a smaller number
  ['trabajé de 8 a 12 de la noche y cobré 40 mil', 40_000],
  ['trabajé de 8 a 12 en el bar y cobré 40 mil', 40_000],
  ['trabajé de 8 a 12 y de 14 a 18 y cobré 40 mil', 40_000], // returned 40030
  ['trabajé desde las 8 hasta las 12 y cobré 40 mil', 40_000], // returned 40012
  ['llegué a las 9 y gasté 40 mil', 40_000], // returned 40009
  ['llegué a las 9.30 y gasté 40 mil', 40_000], // returned 40009.3
  ['llegué 9:30 y gasté 40 mil', 40_000], // returned 40030
  ['gasté 40 mil, son las 18:30', 40_000], // returned 40030
  ['trabajé de 9:30 a 18:30 y cobré 40 mil', 40_000], // returned 40030
  ['trabajé de 8 a 12 y cobré 8500', 8_500], // asked unit_or_total
  ['llegué a las 9 y gasté 8000 efectivo', 8_000], // returned 9
  ['gasté 3500 ayer a las 9', 3_500], // returned 9
  ['nafta 5000 18:30', 5_000], // no amount
  ['nafta 500 18:30', 500], // no amount
  // Controls: these already read right, or ask, and have to keep doing it.
  ['trabajé de 9.30 a 18.30 y cobré 40 mil', 40_000],
  ['trabajé de 9 y media a 18 y cobré 40 mil', 40_000],
  ['abrimos de 10 a 20, vendí 3 tortas a 8000 cada una', 'ask'],
  ['me pidió de 8 a 12 lucas', 'ask'],
  ['me pidió de 80 a 100', 'ask'],
  ['trabajé de 8 a 12', 'ask'], // no other figure to be the amount, so the question stays
  ['compré de 2 a 3 kilos a 5 mil el kilo', 'ask'],
  ['vendí de 10 a 12 a 8000', 'ask'], // a count and its price
  ['compré una caja de 6 a 1200 y 3 mil de flete', 'ask'],
  ['gasté de 3 a 5 pesos', 'ask'],
  ['vendí las 3 a 5 mil', 'ask'], // "las 3" is three of something here
  ['pagué las 3 cuotas de 5 mil', 15_000],
  ['cobré 40 mil por trabajar de 8 a 12', 40_000],
];

// A count beside an hour is still a count, whatever its size, and names no price.
const COUNT_BESIDE_AN_HOUR = ['pagué 3 entradas 20:30', 'compré 3 18:30', '300 clavos 18:30'];

// Beside an amount, a small figure is a time or a number of something. Dropping only the ones that
// look like an hour let the next one into the sum. Found by the review of the rule above.
const SMALL_BESIDE_AN_AMOUNT: Array<[string, Expected]> = [
  ['pagué la 3 de 12, 40 mil', 40_000], // returned 40012
  ['llegué a las 9 menos 10 y gasté 40 mil', 40_000], // returned 40010
  ['trabajé desde las 8 de la mañana a 6 de la tarde y cobré 40 mil', 40_000], // returned 40006
  ['llegué a las 9 y 15 y gasté 40 mil', 'ask'], // returned 40015
  ['trabajé de 8 a 12 y 14 a 18 y cobré 40 mil', 'ask'], // returned 40018
  ['trabajé 8 a 12 y cobré 40 mil', 'ask'], // returned 40012
  ['vendí las 30 y cobré 40 mil', 'ask'], // returned 40030
  ['trabajé de 8 a 12 y cobré 500', 'ask'], // returned 500
  ['gasté 5000 en pan y 50 en caramelos', 'ask'], // returned 5050: the price of asking for the rest
  ['la de 15 a 12 y 800 de envío', 'ask'], // returned 800
  ['compré una caja de 6 a 12 y 5000 de flete', 'ask'], // returned 5000
  // A colon that is not a time.
  ['mesa 4:12500', 12_500], // returned null
  ['cuota 3:5000', 5_000], // returned null
  // Controls.
  ['trabajé desde 8 hasta 12 y cobré 40 mil', 40_000],
  ['trabajé de 16 a 24 y cobré 40 mil', 40_000],
  ['trabajé de 9 a 12:30 y cobré 40 mil', 40_000], // the other end is not a number
  ['trabajé de 9 hasta 12:30 y cobré 40 mil', 40_000],
  ['gasté 5 mil en pan y 60 en caramelos', 5_060],
  ['gasté 30 y 20', 50],
];

describe('hand cases', () => {
  it.each(HAND_CASES)('%j -> %s', (phrase, expected) => {
    const r = parseAmount(phrase);
    if (expected === 'ask') {
      expect(r?.ambiguous).toBe(true);
      expect(r?.reason).toBeTypeOf('string');
    } else if (expected === 'none') {
      expect(r === null || r.value === null).toBe(true);
      expect(r?.ambiguous ?? false).toBe(false);
    } else {
      expect(r?.ambiguous).toBe(false);
      expect(r?.value).toBe(expected);
    }
  });
});

describe('a currency word before the marker', () => {
  it.each(CURRENCY_BEFORE_MARKER)('%j -> %s', (phrase, expected) => {
    const r = parseAmount(phrase);
    if (expected === 'ask') {
      expect(r?.ambiguous).toBe(true);
      expect(r?.reason).toBe('unit_or_total');
    } else {
      expect(r?.ambiguous).toBe(false);
      expect(r?.value).toBe(expected);
    }
  });
});

describe('a currency word before the marker, field by field', () => {
  it('keeps the count and the unit price, and the price span covers the figure only', () => {
    const phrase = '7 cajas de leche a 50 pesos cada una';
    const r = parseAmount(phrase)!;
    expect(r).toMatchObject({ value: 350, quantity: 7, unitPrice: 50, ambiguous: false });
    expect(r.spans.map((x) => [x.text, x.role])).toEqual([
      ['7', 'quantity'],
      ['50', 'unit_price'],
    ]);
  });
});

describe('an hour of the day is not money', () => {
  it.each(HOURS)('%j -> %s', (phrase, expected) => {
    const r = parseAmount(phrase);
    expect(r?.ambiguous).toBe(expected === 'ask');
    expect(r?.value).toBe(expected === 'ask' ? null : expected);
  });
});

describe('a small figure beside an amount is not added to it', () => {
  it.each(SMALL_BESIDE_AN_AMOUNT)('%j -> %s', (phrase, expected) => {
    const r = parseAmount(phrase);
    expect(r?.ambiguous).toBe(expected === 'ask');
    expect(r?.value).toBe(expected === 'ask' ? null : expected);
  });
});

describe('red-team phrases', () => {
  it.each(RED_TEAM)('$phrase -> $expected (earlier: $before)', ({ phrase, expected }) => {
    const r = parseAmount(phrase);
    if (expected === 'ask') {
      expect(r?.ambiguous).toBe(true);
    } else {
      expect(r?.ambiguous).toBe(false);
      expect(r?.value).toBe(expected);
    }
  });
});

describe('words that name a key of Object.prototype', () => {
  // The word tables are plain objects, so "constructor" used to look up Object and the parser
  // multiplied a figure by a function: value NaN with ambiguous:false. Such a word must read like
  // any other unknown noun.
  const SENTENCES = ['pague 3 constructor', 'pague 80 mil al albanil y 5 constructor', 'dos constructor', 'pague constructor 20 mil'];

  it.each(SENTENCES)('%j reads like the same sentence with an ordinary noun', (phrase) => {
    const withoutSpans = (r: ReturnType<typeof parseAmount>) => (r === null ? null : { ...r, spans: [] });
    const r = parseAmount(phrase);
    if (r?.value !== null && r?.value !== undefined) expect(Number.isFinite(r.value)).toBe(true);
    expect(withoutSpans(r)).toStrictEqual(withoutSpans(parseAmount(phrase.replace('constructor', 'carpintero'))));
  });
});

describe('caller slang', () => {
  it('adds a scale word and overrides a built-in one', () => {
    expect(parseAmount('gaste 20 quinas', { quinas: 500 })?.value).toBe(10_000);
    expect(parseAmount('gaste 3 gambas', { gambas: 200 })?.value).toBe(600);
  });

  it('matches a key written with capitals or accents, as the sentence is normalized', () => {
    expect(parseAmount('gaste 20 Quinas', { Quinas: 500 })?.value).toBe(10_000);
    expect(parseAmount('gaste 20 lucas', { lucás: 2000 })?.value).toBe(40_000);
  });

  it.each([-500, 0, Number.NaN, Number.POSITIVE_INFINITY])('rejects a scale of %s instead of returning it as an amount', (bad) => {
    expect(() => parseAmount('gaste 20 quinas', { quinas: bad })).toThrow(RangeError);
  });
});

describe('a count beside an hour', () => {
  it.each(COUNT_BESIDE_AN_HOUR)('%j names no amount', (phrase) => {
    expect(parseAmount(phrase)).toBeNull();
  });
});
