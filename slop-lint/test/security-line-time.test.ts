// A document in a pull request is written by whoever opened it, and lint() runs on it before anyone
// reads it. One line of it must not hold the job: these are lines on which a part of the linter used
// to take the square of their length. The times are CPU time, so a loaded machine does not fail the
// test, and each limit is at least five times what the case takes.
import { describe, expect, it } from 'vitest';
import { lint, rawMatches, RULES } from '../src/lint.ts';
import { maskMarkdown } from '../src/markdown.ts';
import { quotedRanges } from '../src/text.ts';
import type { Format, Genre, Lang } from '../src/types.ts';

const cpuMs = (work: () => void): number => {
  const start = process.cpuUsage();
  work();
  const used = process.cpuUsage(start);
  return (used.user + used.system) / 1000;
};
/** Run once before it is timed, so the compilation of the patterns is not part of the time. */
const warm = (lang: Lang, format: Format, genre?: Genre): void => {
  lint('I built the export in Python in 2023. It ran.', { lang, format, ...(genre === undefined ? {} : { genre }) });
};

describe('the time of the patterns of the rules on one line', () => {
  const spaces = (n: number): string => ' '.repeat(n);
  // The two EST-07 cases with code and an image are plain Markdown: masking writes the run of spaces itself.
  const CASES: Array<{ what: string; text: string; lang: Lang; format: Format; genre?: Genre }> = [
    { what: 'EST-07: "from" and 8,000 spaces', text: `It ran from${spaces(8000)}x`, lang: 'en', format: 'text' },
    { what: 'EST-07: "from" and a code span of 8,000 characters', text: `It ran from \`${'a'.repeat(8000)}\` here.`, lang: 'en', format: 'markdown' },
    { what: 'EST-07: "from" and an inline image of 8,000 characters', text: `It ran from ![x](data:image/png;base64,${'A'.repeat(8000)}) here.`, lang: 'en', format: 'markdown' },
    { what: 'EST-07: "desde" and 8,000 spaces', text: `Va desde${spaces(8000)}x`, lang: 'es', format: 'text' },
    { what: 'EST-03: two nouns and 60,000 spaces', text: `dedicación, responsabilidad${spaces(60_000)}x`, lang: 'es', format: 'text' },
    { what: 'SIN-11: "mi casa, mi perro" and 60,000 spaces', text: `mi casa, mi perro${spaces(60_000)}x`, lang: 'es', format: 'text' },
    { what: 'FMT-01-LIST: a list item of 60,000 spaces', text: `- Power BI\n- ${spaces(60_000)}x`, lang: 'es', format: 'text', genre: 'email' },
    { what: 'MAIL-03: a Spanish subject of 40,000 words', text: `Asunto: ${'oportunidad '.repeat(40_000)}\n\nHola, Laura:`, lang: 'es', format: 'text', genre: 'email' },
    { what: 'MAIL-03: an English subject of 40,000 words', text: `Subject: ${'exciting '.repeat(40_000)}\n\nHi Dana,`, lang: 'en', format: 'text', genre: 'email' },
    { what: 'FMT-04: 60,000 opening braces', text: '{'.repeat(60_000), lang: 'en', format: 'text' },
  ];

  it.each(CASES)('$what take under a second', ({ text, lang, format, genre }) => {
    warm(lang, format, genre);
    expect(cpuMs(() => lint(text, { lang, format, ...(genre === undefined ? {} : { genre }) }))).toBeLessThan(1000);
  }, 120_000);

  it('still finds what the patterns are for', () => {
    const found = (id: string, text: string, lang: Lang): string[] => {
      const rule = RULES.find((r) => r.id === id);
      if (rule?.kind !== 'pattern') throw new Error(id);
      return rawMatches(rule, text, lang).map((m) => text.slice(m.start, m.end));
    };
    expect(found('EST-07', 'I handle everything from  data to  dashboards.', 'en')).toEqual(['from  data to  ']);
    expect(found('EST-07', 'Cubro desde\tdatos hasta tableros.', 'es')).toEqual(['desde\tdatos hasta ']);
    // Masked code leaves spaces between the two words, few or many, and the range is still one.
    expect(found('EST-07', 'It goes from    to    here, and from           data to dashboards.', 'en')).toEqual(['from    to    ', 'from           data to ']);
    expect(found('EST-03', 'Aporto dedicación, responsabilidad , y creatividad.', 'es')).toEqual(['dedicación, responsabilidad , y creatividad']);
    expect(found('EST-03', 'Aporto dedicación, responsabilidad y creatividad.', 'es')).toEqual(['dedicación, responsabilidad y creatividad']);
    expect(found('SIN-11', 'Mi experiencia, mi compromiso  y mi pasión.', 'es')).toHaveLength(1);
    expect(found('SIN-11', 'Mi experiencia, mi compromiso, y mi pasión.', 'es')).toHaveLength(1);
    expect(found('FMT-04', 'Dear {{{name}}}, hello.', 'en')).toEqual(['{{{name}}']);
    expect(found('FMT-04', 'Dear {{name{{}}, hello {{ }}.', 'en')).toEqual(['{{name{{}}', '{{ }}']);
    const list = (text: string) => lint(text, { lang: 'es', genre: 'email' }).findings.filter((f) => f.ruleId === 'FMT-01-LIST').map((f) => f.line);
    expect(list('Hola:\n- Power BI\n-  SQL,\n   y más\n\n- Python\n- dbt\n')).toEqual([2]);
  });
});

describe('the time of Markdown mode on one line', () => {
  const LINES: Array<[string, string]> = [
    ['80,000 [', '['.repeat(80_000)],
    ['40,000 ![', '!['.repeat(40_000)],
    ['40,000 [a](', '[a]('.repeat(40_000)],
    ['a heading with 80,000 spaces', `# a${' '.repeat(80_000)}b`],
    ['a table delimiter with 80,000 spaces', `a|b\n-${' '.repeat(80_000)}x`],
    ['27,000 “a', '“a '.repeat(27_000)],
    ['27,000 «a', '«a '.repeat(27_000)],
  ];

  it.each(LINES)('%s: under a second', (_what, text) => {
    warm('en', 'markdown');
    expect(cpuMs(() => lint(text, { lang: 'en', format: 'markdown' }))).toBeLessThan(1000);
  }, 120_000);

  it('still masks links, images, closed headings and tables, and reads quotations', () => {
    const shown = (s: string) => maskMarkdown(s).text.replace(/ +/gu, ' ').trim();
    expect(shown('See [the guide](https://example.com/a_(b)) now.')).toBe('See the guide ) now.');
    expect(shown('Look ![alt](a.png) and [text][ref].')).toBe('Look and text .');
    expect(shown('[![build](https://example.com/b.svg)](https://example.com) Ready.')).toBe('Ready.');
    expect(shown('## Title ##')).toBe('Title');
    expect(shown('| a | b |\n| :-- | --: |\n| c | d |')).toBe('');
    const quoted = 'Dice “una cosa” y «otra cosa» y "otra más".';
    expect(quotedRanges(quoted).map(([a, b]) => quoted.slice(a, b))).toEqual(['“una cosa”', '«otra cosa»', '"otra más"']);
  });
});

describe('a short list in a mail is a list however wide the space after its markers', () => {
  const lists = (text: string) => lint(text, { lang: 'en', genre: 'email' }).findings.filter((f) => f.ruleId === 'FMT-01-LIST').map((f) => f.line);

  it.each([
    ['two items after two spaces', 'Hi:\n-  SQL\n-  Python\n'],
    ['two numbered items after two spaces', 'Hi:\n1.  SQL\n2.  Python\n'],
    ['three items after three spaces', 'Hi:\n-   SQL\n-   Python\n-   dbt\n'],
    ['two items after a space and a tab', 'Hi:\n- \tSQL\n- \tPython\n'],
  ])('%s: not reported', (_what, text) => {
    expect(lists(text)).toEqual([]);
  });

  it('and one item or four are still reported, at the first', () => {
    expect(lists('Hi:\n-  SQL\n')).toEqual([2]);
    expect(lists('Hi:\n-  SQL\n-  Python\n-  dbt\n-  Go\n')).toEqual([2]);
  });
});
