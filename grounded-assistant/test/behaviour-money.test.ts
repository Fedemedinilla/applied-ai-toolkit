// The money guard's promise: a figure stated as a named service's price is that service's price, or a
// multiple or total the reply itself accounts for, and a date or an "once" multiplies nothing.

import { describe, expect, it } from 'vitest';
import { moneyVerdict, quantityMentioned } from '../src/index.ts';

describe('a multiple of a named row needs the quantity that makes it', () => {
  it('another row’s price that happens to be a multiple is not this row’s price', () => {
    // $15.000 is the blow-dry, and three times the $5.000 eyebrows.
    expect(moneyVerdict('El perfilado de cejas sale $15.000.', null)).toBe('apology');
    expect(moneyVerdict('Para dos: el perfilado de cejas sale $15.000.', null)).toBe('apology');
    expect(moneyVerdict('Para tres: el perfilado de cejas sale $15.000.', null)).toBe('ok');
  });

  it('a price between two multiples is not a multiple', () => {
    // $12.000 is 2.4 times the eyebrows.
    expect(moneyVerdict('Te paso tres opciones. El perfilado de cejas sale $12.000.', null)).toBe('apology');
  });
});

describe('a total introduced after a name has to start from that row', () => {
  it('a real price of something else is not its total', () => {
    expect(moneyVerdict('El perfilado de cejas queda en $78.000.', null)).toBe('apology');
  });

  it('the row does not count itself twice', () => {
    // $18.000 is the toning treatment, and twice the $9.000 beard trim.
    expect(moneyVerdict('El perfilado de barba queda en $18.000.', null)).toBe('apology');
  });
});

describe('a price written before its service', () => {
  it('each figure is judged against the name that follows it, the second one too', () => {
    expect(moneyVerdict('$16.000 el corte de hombre y $65.000 el balayage.', null)).toBe('apology');
    expect(moneyVerdict('$16.000 el corte de hombre y $78.000 el balayage.', null)).toBe('ok');
  });
});

describe('a number word that is not the quantity it looks like', () => {
  // $48.000 is three men's cuts, and nobody asked for three.
  it('a date written without an article does not make an invented total ours', () => {
    expect(quantityMentioned('Feriado, doce de octubre: cerrado.')).toBe(1);
    expect(moneyVerdict('Feriado, doce de octubre: cerrado. El corte de hombre sale $16.000 y el total es $48.000.', null)).toBe('apology');
  });

  it('"once" in English is not eleven', () => {
    expect(quantityMentioned('Once you arrive, ask for Carla.', 'en')).toBe(1);
    expect(moneyVerdict("A men's cut is $16,000. Once you arrive, the total is $48,000.", null, 'en')).toBe('apology');
  });

  it('half a dozen is six, not twelve', () => {
    expect(quantityMentioned('Half a dozen braids.', 'en')).toBe(6);
    expect(moneyVerdict("Half a dozen men's cuts come to $96,000.", null, 'en')).toBe('ok');
    expect(moneyVerdict("Half a dozen men's cuts come to $192,000.", null, 'en')).toBe('apology');
  });
});
