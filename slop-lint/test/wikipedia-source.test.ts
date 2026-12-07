// Six catalog rules cite Wikipedia's list of signs of AI writing, and their SARIF help link opened
// en.wikipedia.org/wiki/Signs_of_AI_writing. On 7 December 2026 that title held an article about the
// list ("a community-maintained resource on English Wikipedia"), with a hatnote to the list itself,
// Wikipedia:Signs of AI writing. A help link has to open the page the rule quotes.
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { MESSAGE_VARIANTS } from '../src/messages.ts';
import { GENRE_RULES, RULES, ruleById } from '../src/rules.ts';
import { helpUri, toSarif } from '../src/sarif.ts';

const LIST = 'https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing';
// A rule that lost its URL would drop out of the filter below, so the six that quote the list are named.
const QUOTING = ['EST-01', 'EST-02', 'EST-07', 'FMT-05', 'ORT-05', 'RET-03'];

describe("the rules that cite Wikipedia's list of signs of AI writing", () => {
  const cited = [...RULES, ...GENRE_RULES].filter(
    (r) => /Signs of AI writing/u.test(r.source.ref) && helpUri(r.source.ref)?.includes('wikipedia.org') === true,
  );

  it('link the list itself, not the article about it', () => {
    expect(cited.map((r) => r.id)).toEqual(expect.arrayContaining(QUOTING));
    for (const r of cited) expect(helpUri(r.source.ref), r.id).toBe(LIST);
  });

  it('carry the link into SARIF, as the help link and in the source', () => {
    const text = "It's not just a job, it's a calling.";
    const rules = toSarif([{ uri: 'a.txt', text, result: lint(text, { lang: 'en' }) }]).runs[0].tool.driver.rules;
    const est01 = rules.find((r) => r.id === 'EST-01');
    expect(est01?.helpUri).toBe(LIST);
    expect(est01?.properties.source).toContain('(en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing)');
  });
});

describe('ORT-05, em dash density', () => {
  it('names the section it rests on, which Wikipedia now files under its historical indicators', () => {
    expect(ruleById('ORT-05').source.ref).toContain('"Overuse of em dashes (2022–September 2026)", under "Historical indicators"');
  });

  it('says so in its note, in a cover letter and in the other genres', () => {
    for (const note of [ruleById('ORT-05').deviation, MESSAGE_VARIANTS['ORT-05']?.deviation]) expect(note).toContain('historical indicators');
  });
});
