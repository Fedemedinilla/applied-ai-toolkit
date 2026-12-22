// The limits and refusals the README states hold at the number and one past it, through lint() and
// validateConfig(). The numbers are literals on purpose, so moving a threshold in src/ does not
// move the expectation with it. All text is fictional.
import { describe, expect, it } from 'vitest';
import { validateConfig } from '../src/config.ts';
import { lint } from '../src/lint.ts';
import type { Lang, LintResult } from '../src/types.ts';

const of = (result: LintResult, id: string) => result.findings.filter((f) => f.ruleId === id);
const cats = (n: number) => Array.from({ length: n }, () => 'cat').join(' ');

describe('the score', () => {
  it('stops at 0 when medium findings alone cost more than 15 points', () => {
    const result = lint('Vas hoy? '.repeat(11).trim(), { lang: 'es' });
    expect(result.findings.filter((f) => f.severity === 'high')).toEqual([]);
    expect(of(result, 'ORT-01')).toHaveLength(11);
    expect(result.score.points).toBe(0);
  });
});

describe('a quotation is exempt up to 80 characters, quote marks included', () => {
  const quote = (length: number) => `"${'a'.repeat(length - 2 - ' proven track record'.length)} proven track record"`;
  const hits = (length: number) => of(lint(`The posting says ${quote(length)} twice.`, { lang: 'en' }), 'LEX-03').length;

  it('exempts 80 and reports 81', () => {
    expect([quote(80).length, quote(81).length]).toEqual([80, 81]);
    expect(hits(80)).toBe(0);
    expect(hits(81)).toBe(1);
  });
});

describe('the structural limits', () => {
  it.each([
    ['en', 35],
    ['es', 40],
  ] as Array<[Lang, number]>)('lets a sentence in %s have %i words and reports one more', (lang, limit) => {
    expect(of(lint(`${cats(limit)}.`, { lang }), 'EST-10')).toHaveLength(0);
    expect(of(lint(`${cats(limit + 1)}.`, { lang }), 'EST-10')).toHaveLength(1);
  });

  it('asks for one anchor per 35 words of prose', () => {
    const esp02 = (words: number, anchors: string[]) => of(lint(`${cats(words - anchors.length)} ${anchors.join(' ')}.`, { lang: 'en' }), 'ESP-02').length;
    expect(esp02(34, [])).toBe(0);
    expect(esp02(35, [])).toBe(1);
    expect(esp02(70, ['2023', '2024'])).toBe(0);
    expect(esp02(71, ['2023', '2024'])).toBe(1);
  });

  it('takes a rhythm whose variation is 0.25 and reports one under it', () => {
    const text = (short: number, long: number) => [short, short, short, short, long, long, long, long].map((n) => `C${cats(n).slice(1)}.`).join(' ');
    const even = lint(text(6, 10), { lang: 'en' });
    expect(even.stats.sentenceLengthCV).toBe(0.25);
    expect(of(even, 'EST-11')).toHaveLength(0);
    expect(of(lint(text(6, 9), { lang: 'en' }), 'EST-11')).toHaveLength(1);
  });
});

describe('Spanish signs and rayas', () => {
  const es = (text: string) => lint(text, { lang: 'es' }).findings.map((f) => [f.ruleId, f.detail]);

  it('reports a missing ¡ as it does a missing ¿', () => {
    expect(es('Vamos al cierre de 2023!')).toEqual([['ORT-01', 'missing ¡']]);
  });

  it('reports a second closing sign that has no opening one in the same sentence', () => {
    expect(es('¿Venís el lunes? y el martes?')).toEqual([['ORT-01', 'missing ¿']]);
  });

  it('reports a raya glued between two words once, not also as an open aside', () => {
    expect(es('Medimos el costo—beneficio en 2023.').map(([id]) => id)).toEqual(['ORT-03']);
  });

  it('reports the third raya of a sentence as an aside that never closes', () => {
    expect(es('Ana —la analista— llegó —tarde en 2023.')).toEqual([['ORT-04', 'aside not closed']]);
  });
});

describe('directives', () => {
  const md = (source: string) => lint(source, { lang: 'en', format: 'markdown' });

  it('does not let a disable ... enable region suppress a disqualify rule', () => {
    const result = md('<!-- slop-lint-disable FMT-04 -->\nI want to join [Company Name] in 2024.\n<!-- slop-lint-enable -->\n');
    expect(result.findings.map((f) => f.ruleId)).toEqual(['FMT-04']);
    expect(result).toMatchObject({ disqualified: true, passesTier1: false, score: { points: 0 } });
    expect(result.suppressed).toBeUndefined();
    expect(result.directiveProblems?.map((f) => f.ruleId)).toEqual(['SUP-02']);
  });

  it('lints a line with a pipe that no delimiter row follows: it is not a table', () => {
    const result = md('I am passionate about data | and people.\nA follow-up note from 2023.\n');
    expect(result.findings.map((f) => [f.ruleId, f.line])).toEqual([['LEX-03', 1]]);
  });
});

describe('the config', () => {
  const rule = { id: 'X-SYNERGY', message: 'm', suggestion: 's', lang: 'en', level: 1, severity: 'high', pattern: 'synergy' };

  it('refuses a custom id that only starts like one', () => {
    expect(() => validateConfig({ rules: [rule] })).not.toThrow();
    for (const id of ['X-Synergy', 'X-SYNERGY_2', 'X-SYNERGY NOW', 'X-SYNERGY-']) {
      expect(() => validateConfig({ rules: [{ ...rule, id }] }), id).toThrow(/^rules\[0\]\.id: must start with X-/u);
    }
  });

  it('refuses a pattern that only a probe text shows to match the empty string', () => {
    expect(() => validateConfig({ rules: [{ ...rule, pattern: '(?=(a?))\\1' }] })).toThrow(/^rules\[0\]\.pattern: matches the empty string/u);
  });
});
