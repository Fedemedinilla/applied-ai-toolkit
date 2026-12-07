// EST-11 measures rhythm: the coefficient of variation of the prose sentences' lengths, from 8 of
// them up. A mail is short and each sentence is as long as what it says, so a flat rhythm there says
// little. The D3 audit of 2026-12-04 found EST-11 right on no mail of the labelled set and wrong on 2
// of the 14 human ones (email-es-04 and email-en-04). The email profile turns it off, as the
// follow-up profile already did.
import { describe, expect, it } from 'vitest';
import { loadSets } from '../scripts/genre-eval.ts';
import { lint } from '../src/lint.ts';

describe('EST-11 is off in email', () => {
  const flat = Array.from({ length: 9 }, (_, i) => `I sent the report on day ${i + 1} as planned.`).join(' ');
  const ids = (text: string, genre?: 'email') => lint(text, { lang: 'en', anchors: ['report'], ...(genre === undefined ? {} : { genre }) }).findings.map((f) => f.ruleId);

  it('leaves a flat rhythm alone in a mail and still reports it in a cover letter', () => {
    expect(ids(flat)).toContain('EST-11');
    expect(ids(flat, 'email')).not.toContain('EST-11');
  });

  it('no longer reports the two human mails it flagged in the labelled set', () => {
    const items = loadSets(new URL('../fixtures', import.meta.url).pathname).flatMap((s) => s.items.map((i) => ({ ...i, lang: s.lang })));
    for (const id of ['email-es-04', 'email-en-04']) {
      const item = items.find((i) => i.id === id);
      expect(item, id).toBeDefined();
      if (item === undefined) continue;
      expect(item.kind, id).toBe('human');
      const options = { lang: item.lang, ...(item.variety === undefined ? {} : { variety: item.variety }) };
      expect(lint(item.text, options).findings.map((f) => f.ruleId), id).toContain('EST-11');
      expect(lint(item.text, { ...options, genre: 'email' }).findings.map((f) => f.ruleId), id).not.toContain('EST-11');
    }
  });
});
