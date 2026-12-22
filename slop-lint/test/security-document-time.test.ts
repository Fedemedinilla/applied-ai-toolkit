// The companion of security-line-time.test.ts for size instead of shape: lint() used to compare every
// hit with every other hit, and every sentence with every block and every code span; the SARIF log
// counted each column from the start of its line, and enough findings overflowed the stack of the text
// report. A document of a few hundred kilobytes, which any pull request can add, then took minutes.
// The times are CPU time, and each limit is at least five times what the case takes.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { blockSentences, maskMarkdown } from '../src/markdown.ts';
import { toSarif } from '../src/sarif.ts';
import type { Format } from '../src/types.ts';

const cpuMs = (work: () => void): number => {
  const start = process.cpuUsage();
  work();
  const used = process.cpuUsage(start);
  return (used.user + used.system) / 1000;
};

describe('the time of a large document', () => {
  const DOCUMENTS: Array<[string, string, Format]> = [
    ['40,000 emoji, one finding each', '\u{1F600}'.repeat(40_000), 'text'],
    ['40,000 one-word list items', '- a\n'.repeat(40_000), 'markdown'],
    ['80,000 one-word paragraphs', 'a\n\n'.repeat(80_000), 'markdown'],
    ['40,000 code spans', '`a` '.repeat(40_000), 'markdown'],
    ['one sentence with 25,000 code spans', 'a `b` '.repeat(25_000), 'markdown'],
    ['18,000 sentences with a code span each', 'Aa bb cc `d`. '.repeat(18_000), 'markdown'],
    ['20,000 code spans with a comment after each', '`a` <!-- b --> '.repeat(20_000), 'markdown'],
    ['one directive that repeats a rule 20,000 times, over 20,000 findings', `<!-- slop-lint-disable LEX-03${' LEX-03'.repeat(20_000)} -->${'unlock '.repeat(20_000)}`, 'markdown'],
  ];

  it.each(DOCUMENTS)('%s: under two and a half seconds', (_what, text, format) => {
    lint('I built the export in Python in 2023. It ran.', { lang: 'en', format });
    expect(cpuMs(() => lint(text, { lang: 'en', format }))).toBeLessThan(2500);
  }, 120_000);

  it('writes the SARIF log of 20,000 findings on one line in under two and a half seconds', () => {
    const text = '—'.repeat(20_000);
    const result = lint(text, { lang: 'en' });
    expect(cpuMs(() => toSarif([{ uri: 'a.md', text, result }]))).toBeLessThan(2500);
  }, 120_000);

  it('prints the text report of 130,000 findings instead of a stack trace', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'slop-lint-big-')), 'dashes.txt');
    writeFileSync(file, '—'.repeat(130_000));
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../cli.ts', import.meta.url)), file, '--lang', 'en', '--no-config'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain('129999 findings');
    expect(r.status).toBe(0);
  }, 120_000);
});

describe('what the document passes read is the same', () => {
  it('ends a sentence before a code span only after terminal punctuation and a space', () => {
    const texts = (s: string) => blockSentences(maskMarkdown(s)).map((x) => s.slice(x.start, x.end));
    // The code is masked, so a sentence that opens with it starts at the word after it.
    expect(texts('It runs. `lint` is pure. It is `fast`, and `small`.')).toEqual(['It runs.', 'is pure.', 'It is `fast`, and `small`.']);
    expect(texts('He said "it runs." `lint` agreed (always!) `twice` over it all.')).toEqual(['He said "it runs."', 'agreed (always!)', 'over it all.']);
    expect(texts('Stop.`a` goes on. ) `b` too. ." `c` ends.')).toEqual(['Stop.`a` goes on.', ') `b` too.', '."', 'ends.']);
  });

  it('counts the columns of the SARIF log in code points', () => {
    const text = 'Uno 😀 dos 😀😀 — tres — cuatro\n😀 —';
    const result = lint(text, { lang: 'en' });
    const columns = toSarif([{ uri: 'a.md', text, result }]).runs[0].results.map((r) => {
      const { startLine, startColumn, endColumn } = r.locations[0]!.physicalLocation.region;
      return `${r.ruleId} ${startLine}:${startColumn}-${endColumn}`;
    });
    expect(columns).toEqual(['FMT-02 1:5-6', 'FMT-02 1:11-12', 'FMT-02 1:12-13', 'ORT-05 1:21-22', 'FMT-02 2:1-2', 'ORT-05 2:3-4']);
  });

  it('credits the directive written closest to the finding, and reports the ones it does not need', () => {
    const source = '<!-- slop-lint-disable LEX-03, LEX-03: far -->\n<!-- slop-lint-disable LEX-03: near -->\nI am passionate about data.\n<!-- slop-lint-enable -->\n';
    const { findings, suppressed, directiveProblems } = lint(source, { lang: 'en', format: 'markdown' });
    expect(findings.map((f) => f.ruleId)).toEqual([]);
    expect(suppressed?.map((f) => f.suppressedBy.reason)).toEqual(['near']);
    expect(directiveProblems?.map((f) => `${f.ruleId} ${f.line}`)).toEqual(['SUP-01 1', 'SUP-01 1']);
  });
});

describe('the time of many directives', () => {
  const lex = ' LEX-03'.repeat(20_000);
  const DOCUMENTS: Array<[string, string]> = [
    ['a disable and an enable that repeat a rule 20,000 times', `<!-- slop-lint-disable${lex} -->unlock <!-- slop-lint-enable${lex} -->`],
    ['40,000 disables of a rule, a finding after each', '<!-- slop-lint-disable LEX-03 -->unlock '.repeat(40_000)],
  ];

  it.each(DOCUMENTS)('%s: under four and a half seconds', (_what, text) => {
    expect(cpuMs(() => lint(text, { lang: 'en', format: 'markdown' }))).toBeLessThan(4500);
  }, 120_000);

  it('and each finding is still credited to the narrowest directive around it, the first of two alike', () => {
    const reasons = (source: string) => lint(source, { lang: 'en', format: 'markdown' }).suppressed?.map((f) => f.suppressedBy.reason);
    const BAD = 'I am passionate about data.';
    expect(reasons(`<!-- slop-lint-disable LEX-03: far -->\n${BAD}\n<!-- slop-lint-disable LEX-03: near -->\n${BAD}\n<!-- slop-lint-enable LEX-03 -->`)).toEqual(['far', 'near']);
    expect(reasons(`<!-- slop-lint-disable LEX-03: first -->\n<!-- slop-lint-disable LEX-03: second -->\n${BAD}`)).toEqual(['first']);
    expect(reasons(`<!-- slop-lint-disable LEX-03: file -->\n<!-- slop-lint-disable-next-line LEX-03: line -->\n${BAD}\n\n${BAD}`)).toEqual(['line', 'file']);
    expect(reasons(`<!-- slop-lint-disable-next-line LEX-03: line -->\n<!-- slop-lint-disable LEX-03: span -->${BAD}<!-- slop-lint-enable -->`)).toEqual(['span']);
  });

  it('and an enable reports each rule it names that is not open, as often as it is written', () => {
    const { directiveProblems } = lint('<!-- slop-lint-disable LEX-03 -->\nunlock\n<!-- slop-lint-enable LEX-03, LEX-03, EST-10, EST-10 -->\n<!-- slop-lint-enable LEX-03 -->', { lang: 'en', format: 'markdown' });
    expect(directiveProblems?.map((f) => `${f.ruleId} ${f.line}`)).toEqual(['SUP-03 3', 'SUP-03 3', 'SUP-03 4']);
  });
});

describe('the time of the blocks of a Markdown document', () => {
  // About 400 KB each.
  const SIZE = 400_000;
  const fill = (unit: string): string => unit.repeat(Math.floor(SIZE / unit.length));
  const DOCUMENTS: Array<[string, string]> = [
    ['openers in one paragraph and a closing mark in the next', `${fill('a <!--\n')}\n-->`],
    ['the same on one line', `${fill('a <!--')}\n\n-->`],
    ['a line of nested list items and as many blank lines', `${'- + '.repeat(SIZE / 8)}a\n${'\n'.repeat(SIZE / 2)}`],
    ['the same with a comment open', `${'- + '.repeat(SIZE / 8)}<!--\n${'\n'.repeat(SIZE / 2)}`],
    ['a line of list markers that is almost a thematic break', `${fill('- ')}a`],
  ];

  it.each(DOCUMENTS)('%s: under three seconds', (_what, text) => {
    maskMarkdown('- a <!-- b -->\n\n  ```\n  c\n  ```\n');
    expect(cpuMs(() => maskMarkdown(text))).toBeLessThan(3000);
  }, 120_000);
});
