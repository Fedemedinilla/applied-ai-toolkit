import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The blind voice test of CASE-STUDY.md (audit of 2026-12-13). Its 24/24 per language is the
// case study's result. How many people read the pieces is recorded nowhere in the repository,
// and Federico does not know it either (2026-12-14), so the case study keeps the result and names
// no count of readers, as the post on his site does since that site's pull request 212.
const CASE_STUDY = readFileSync(new URL('../CASE-STUDY.md', import.meta.url), 'utf8');
// The paragraph that explains the 24/24. Other sections count the judges of their own runs.
const VOICE_TEST = CASE_STUDY.split(/\n\s*\n/).find((p) => p.includes('blind voice test')) ?? '';
const READERS = /\b(?:one|two|three|four|five|\d+) (?:independent )?(?:readers|judges|raters|people)\b/i;

describe('the blind voice test of the case study', () => {
  it('keeps its result', () => {
    expect(CASE_STUDY).toContain('24/24 per language');
  });

  it('names no count of readers, which the repository does not record', () => {
    expect(VOICE_TEST).toContain('shuffled without labels');
    expect(VOICE_TEST.match(READERS)?.[0] ?? null).toBeNull();
  });

  it('reads a count of readers in the phrasings it guards against, and nothing else', () => {
    for (const s of ['two independent readers had to say', 'two readers', '3 judges', 'two raters', 'four people']) expect(s).toMatch(READERS);
    for (const s of ['a blind voice test', 'a reader without the fact sheet', 'two variants', 'the readers of the blog', 'four businesses'])
      expect(s).not.toMatch(READERS);
  });
});
