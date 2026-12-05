// The English WhatsApp set holds 80 turns of MultiWOZ, chat that people wrote (fixtures/whatsapp/en.json,
// items 11 to 90). On 4 December 2026 the whatsapp profile reported 9 of their sentences at level 2.
// Each test here takes one of those sentences, as the set holds it, and pins what the profile does.
// The cover letter keeps every rule, so each rule still fires there on the same words.
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import type { Genre } from '../src/types.ts';

const rules = (text: string, genre: Genre) => lint(text, { lang: 'en', genre }).findings.map((f) => f.ruleId);

describe('the whatsapp profile on real chat', () => {
  it('leaves days typed in lowercase alone, as a chat types them (SIN-EN-06)', () => {
    for (const text of ["I don't care as long as I arrive by 08:30 on monday.", 'Book it for 7 people, 3 nights, starting sunday.', 'Please book it for 2 people for 2 nights starting sunday.']) {
      expect(rules(text, 'whatsapp'), text).not.toContain('SIN-EN-06');
      expect(rules(text, 'cover-letter'), text).toContain('SIN-EN-06');
    }
  });
});

describe('the whatsapp profile on real chat, "actually"', () => {
  it('leaves "actually" alone: in a chat it is the English word, not "actualmente" (SIN-EN-01)', () => {
    const text = 'Yes, actually there is one more thing.';
    expect(rules(text, 'whatsapp')).not.toContain('SIN-EN-01');
    expect(rules(text, 'cover-letter')).toContain('SIN-EN-01');
  });
});

describe('EST-07 on literal routes', () => {
  // "From X to Y" is a false range when its ends are abstract. A named place, or a trip someone
  // is making ("headed to"), is a route, in every genre.
  it('leaves a route between named places alone', () => {
    for (const text of ['Hi, can you help me find a train from Wexbridge to Brennick New Street?', 'I am departing from Harlan Eastgate heading to Wexbridge.', 'Viajo desde Córdoba hasta Rosario el lunes.']) {
      for (const genre of ['whatsapp', 'cover-letter'] as const) {
        const lang = text.startsWith('Viajo') ? 'es' : 'en';
        expect(lint(text, { lang, genre }).findings.map((f) => f.ruleId), `${genre}: ${text}`).not.toContain('EST-07');
      }
    }
  });

  it('leaves a trip alone when a verb of movement comes before "to"', () => {
    const text = "I need to be picked up from velling corner and I'm headed to the corriby hall.";
    expect(rules(text, 'whatsapp')).not.toContain('EST-07');
    expect(rules(text, 'cover-letter')).not.toContain('EST-07');
  });

  it('still reports an abstract range, also at the start of a sentence', () => {
    for (const text of ['I handle everything from analysis to strategy.', 'From analysis to strategy, I cover it all.', 'from design to launch, all of it']) {
      expect(rules(text, 'whatsapp'), text).toContain('EST-07');
      expect(rules(text, 'cover-letter'), text).toContain('EST-07');
    }
    expect(lint('Cubro desde el análisis hasta la estrategia.', { lang: 'es', genre: 'whatsapp' }).findings.map((f) => f.ruleId)).toContain('EST-07');
  });
});
