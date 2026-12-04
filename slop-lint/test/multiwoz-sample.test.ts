// slop-lint/scripts/multiwoz-sample.ts draws the MultiWOZ turns of the WhatsApp labelled set.
// MultiWOZ is not in the repository, so these tests check the parts that decide what reaches the
// set: the seeded order, the stop at the sentence count, and the replacement of real places.
import { describe, expect, it } from 'vitest';
import { anonymise, replacements, rng, sample, TOWNS } from '../scripts/multiwoz-sample.ts';

const DB: Record<string, unknown[]> = {
  restaurant: [{ name: 'the varsity restaurant', address: '35 st. andrews street city centre' }],
  hotel: [{ name: 'acorn guest house', address: '154 chesterton road' }],
  attraction: [{ name: 'old schools', address: 'trinity lane' }],
  police: [{ name: 'Parkside Police Station', address: 'Parkside, Cambridge' }],
  taxi: [{ taxi_types: ['toyota', 'bmw'] }],
};
const table = replacements((name) => DB[name] ?? []);

describe('the MultiWOZ sample', () => {
  it('draws the same numbers from the same seed', () => {
    const a = rng(7);
    const b = rng(7);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect(first.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('replaces venues in any case, with or without "the" and "restaurant", and keeps the case', () => {
    for (const typed of ['The Varsity Restaurant', 'the varsity', 'Varsity', 'acorn guest house', 'Old Schools']) {
      const out = anonymise(`I like ${typed} a lot.`, table);
      expect(out, typed).not.toMatch(/varsity|acorn|old schools/i);
    }
    expect(anonymise('meet at old schools', table)).toMatch(/^meet at [a-z ]+$/);
    expect(anonymise('Meet At Old Schools', table)).toMatch(/^Meet At [A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  it('replaces towns, streets, phone numbers, postcodes and car makes', () => {
    const out = anonymise(
      'A train from London Kings Cross to Cambridge. It is on Trinity Lane, cb21tt, phone 01223336233 or 07218068540. The car is a blue BMW.',
      table,
    );
    for (const real of [...Object.keys(TOWNS), 'trinity', 'cb21tt', '01223336233', '07218068540', 'bmw']) expect(out.toLowerCase(), real).not.toContain(real);
    expect(out).toContain('01200000000');
    expect(out).toContain('07700000000');
    expect(out).toMatch(/qx21tt/);
  });

  it('leaves words that only contain a name alone', () => {
    expect(anonymise('Ely is near; jelly is not. Cambridgeshire too.', table)).toBe('Dunmere is near; jelly is not. Cambridgeshire too.');
  });

  it('takes one turn per dialogue in seeded order and stops at the sentence count', () => {
    const dialogues = Array.from({ length: 20 }, (_, i) => ({
      dialogue_id: `D${String(i).padStart(2, '0')}`,
      turns: [
        { speaker: 'USER' as const, utterance: `First turn of ${i}. It has two sentences.` },
        { speaker: 'SYSTEM' as const, utterance: `Second turn of ${i}.` },
      ],
    }));
    const items = sample(dialogues, table, 11, 5);
    expect(items[0]?.id).toBe('whatsapp-en-11');
    expect(new Set(items.map((i) => i.source.split(' ')[0])).size).toBe(items.length);
    const count = items.reduce((n, i) => n + i.sentences.length, 0);
    expect(count).toBeGreaterThanOrEqual(5);
    expect(count - (items.at(-1)?.sentences.length ?? 0)).toBeLessThan(5);
    expect(sample(dialogues, table, 11, 5)).toEqual(items);
    for (const item of items) expect(item.sentences.map((s) => s.text).join(' ')).toBe(item.text);
  });
});
