// What the author of a document can do to keep its text from the rules without anyone being told.
// The directives are the open way, and "suppressions": { "mask": false } makes every one of them
// name its rules. These ways left no trace: a Markdown opener that GitHub shows as text and the
// linter read as a comment or a code block to the end of the file, and a file name that a glob of
// the config does not match.
import { describe, expect, it } from 'vitest';
import { settingsFor, validateConfig } from '../src/config.ts';
import { matchesAny } from '../src/glob.ts';
import { lint } from '../src/lint.ts';

const BANNED = 'I am passionate about data, [Company Name].';
const ids = (source: string) =>
  lint(source, { lang: 'en', format: 'markdown', suppressions: { allowDisqualify: false, mask: false } }).findings.map((f) => f.ruleId);

describe('Markdown that GitHub shows as text is linted', () => {
  it.each([
    // CommonMark 0.31.2, 6.6 (raw HTML): in a paragraph a comment needs its closing mark, or <!-- is text.
    ['an unclosed <!-- inside a paragraph', `Notes <!--\n\n${BANNED}\n`],
    ['a <!-- inside a paragraph whose --> is in another one', `Notes <!--\n\n${BANNED}\n\n--> end.\n`],
    ['the same with CRLF line ends', `Notes <!--\r\n\r\n${BANNED}\r\n`],
    // The same section: <!--> and <!---> are whole comments with nothing in them.
    ['<!-->', `<!-->\n\n${BANNED}\n`],
    ['<!--->', `<!--->\n\n${BANNED}\n`],
    // 4.5 (fenced code blocks): the line that opens a fence of backticks holds no other backtick, so this is inline code.
    ['a line of ```inline code```', `\`\`\`npm i\`\`\`\n\n${BANNED}\n`],
  ])('after %s', (_what, source) => {
    expect(ids(source)).toEqual(['LEX-03', 'FMT-04']);
  });

  it.each([
    ['a comment in a paragraph', `Notes <!-- ${BANNED} --> end.\n`],
    ['a comment over two lines of a paragraph', `Notes <!-- old:\n${BANNED} --> end.\n`],
    ['a comment block with a blank line in it', `<!--\n${BANNED}\n\n${BANNED}\n-->\n\nI use Python.\n`],
    ['a comment block that nothing closes', `<!--\n\n${BANNED}\n`],
    ['a comment that inline code does not open', `\`<!--\` opens one. <!-- ${BANNED} -->\n`],
    ['a fence with a language', `\`\`\`js\n${BANNED}\n\`\`\`\n`],
    ['a fence of tildes with a backtick in its line', `~~~ a\`b\n${BANNED}\n~~~\n`],
    ['a fence that nothing closes', `\`\`\`\n${BANNED}\n`],
  ])('and what GitHub hides or shows as code is not: %s', (_what, source) => {
    expect(ids(source)).toEqual([]);
  });

  it('reads 30,000 openers that are text in under two seconds', () => {
    const start = process.cpuUsage();
    lint(`${'a <!--\n\n'.repeat(30_000)}-->`, { lang: 'en', format: 'markdown' });
    const used = process.cpuUsage(start);
    expect((used.user + used.system) / 1000).toBeLessThan(2000);
  }, 60_000);
});

describe('an opener that is out of its place in the blocks of the document hides nothing', () => {
  it.each([
    // 4.6 (HTML blocks): from its <!-- to the line with its --> a comment block holds no other block.
    ['a fence of backticks inside a comment', `<!--\n\`\`\`\n-->\n\n${BANNED}\n`],
    ['a fence of tildes inside a comment', `<!--\n~~~\n-->\n\n${BANNED}\n`],
    ['a fence inside an HTML block, which a blank line ends', `<div>\n\`\`\`\n\n${BANNED}\n`],
    // 4.5 (fenced code blocks): a fence is indented three spaces at most from the content it stands in.
    ['a fence indented four spaces after a blank line', `Notes.\n\n    \`\`\`\n\n${BANNED}\n`],
    ['a fence indented with a tab', `Notes.\n\n\t\`\`\`\n\n${BANNED}\n`],
    ['a fence indented four spaces in a paragraph', `Notes\n    \`\`\`\n\n${BANNED}\n`],
    ['a closing fence indented four spaces, which is one more line of the code', `\`\`\`\nnpm i\n    \`\`\`\n\`\`\`\n\n${BANNED}\n`],
    // 5.2 (list items) and 5.1 (block quotes): a block ends with the item or the quote it stands in.
    ['a fence in a list item that nothing closes', `- one\n\n  \`\`\`\n  npm i\n\n${BANNED}\n`],
    ['a comment in a list item that nothing closes', `1. one\n   <!--\n\n${BANNED}\n`],
    ['a fence on the line of its list marker', `- \`\`\`\n  npm i\n\n  npm t\n  \`\`\`\n\n${BANNED}\n`],
    ['a comment in a quote that nothing closes', `> <!--\n\n${BANNED}\n`],
    // 2.4 (backslash escapes): \<!-- is text.
    ['an escaped <!-- with its -->', `Notes \\<!-- x\n${BANNED} -->\n`],
  ])('after %s', (_what, source) => {
    expect(ids(source)).toEqual(['LEX-03', 'FMT-04']);
  });

  it.each([
    // 6.6 (raw HTML): each list item, each heading and each quoted paragraph is its own run of text.
    ['one list item to another', `- one <!--\n- ${BANNED}\n- -->\n`],
    ['a heading to the paragraph under it', `# One <!--\n${BANNED}\n-->\n`],
    ['a quoted paragraph to the next one', `> One <!--\n>\n> ${BANNED}\n>\n> -->\n`],
  ])('a comment does not run from %s', (_what, source) => {
    expect(ids(source)).toEqual(['LEX-03', 'FMT-04']);
  });

  it.each([
    ['a comment that opens on the line of a list marker', `- <!--\n\n  ${BANNED}\n\n  -->\n`],
    ['a comment indented as the content of a nested item', `- a\n\n  - b\n\n    <!--\n\n    ${BANNED}\n\n    -->\n`],
    ['a comment indented as the content of a numbered item', `10. a\n\n    <!--\n\n    ${BANNED}\n\n    -->\n`],
    ['a comment in a quote with a blank line in it', `> <!--\n>\n> ${BANNED}\n>\n> -->\n`],
    ['a comment with a blank line in an HTML block', `<details>\n    <!--\n\n    ${BANNED}\n\n    -->\n</details>\n`],
    ['a fence indented as the content of a nested item', `- a\n\n  1. b\n\n     \`\`\`\n     ${BANNED}\n\n     ${BANNED}\n     \`\`\`\n`],
    ['a fence indented with a tab under a list item', `- a\n\n\t\`\`\`\n\t${BANNED}\n\t\`\`\`\n`],
    ['a fence in a quote', `> \`\`\`\n> ${BANNED}\n>\n> ${BANNED}\n> \`\`\`\n`],
  ])('and what GitHub hides or shows as code there is still not linted: %s', (_what, source) => {
    expect(ids(source)).toEqual([]);
  });

  it('goes on with the list item after a line that is not indented, as the paragraph does', () => {
    expect(ids(`- one\ntwo\n\n  \`\`\`\n  ${BANNED}\n  \`\`\`\n\n${BANNED}\n`)).toEqual(['LEX-03', 'FMT-04']);
  });

  it('applies a directive in a list item, and not one inside a comment or a code block', () => {
    const found = (source: string) => lint(source, { lang: 'en', format: 'markdown' }).findings.map((f) => `${f.ruleId} ${f.line}`);
    expect(found(`- <!-- slop-lint-disable-next-line LEX-03 -->\n  I am passionate about data.\n`)).toEqual([]);
    expect(found(`<!--\n<!-- slop-lint-disable LEX-03 -->\nI am passionate about data.\n`)).toEqual(['LEX-03 3']);
    expect(found(`- \`\`\`\n\n  <!-- slop-lint-disable LEX-03 -->\n  \`\`\`\n- I am passionate about data.\n`)).toEqual(['LEX-03 5']);
  });
});

describe('** in a glob is any run of characters, as the README says', () => {
  it.each([['a line feed', 'docs/a\nb.md'], ['a carriage return', 'docs/a\rb.md'], ['a line separator', 'docs/a\u2028b.md']])('%s in a file name included', (_what, path) => {
    expect(matchesAny(['docs/**'], path)).toBe(true);
    expect(matchesAny(['**/*.md'], path)).toBe(true);
    // The rule the config makes strict for docs/** fails this file too.
    const config = validateConfig({ lang: 'en', overrides: [{ files: ['docs/**'], ruleSettings: { 'ORT-05': { level: 1 } } }] });
    expect(settingsFor(config, path).rules.find((r) => r.id === 'ORT-05')?.level).toBe(1);
  });

  it('and * still stays inside one path segment', () => {
    expect(matchesAny(['docs/*'], 'docs/a/b.md')).toBe(false);
    expect(matchesAny(['docs/?.md'], 'docs/\n.md')).toBe(true);
  });
});
