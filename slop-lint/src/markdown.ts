import { splitSentences, type Span } from './text.ts';

/**
 * A block of a Markdown document, by the offsets of its first and last character.
 * A paragraph is running prose; a list item, a heading and a quote are not.
 */
export interface Block {
  kind: 'paragraph' | 'list' | 'heading' | 'quote';
  start: number;
  end: number;
}

export interface MarkdownView {
  /**
   * The input with every removed span replaced by spaces. Newlines are kept, so the
   * text has the same length and every offset, line and column of the input.
   */
  text: string;
  blocks: Block[];
  /** Offsets of the inline code spans that were masked, as [start, end). */
  code: Array<[number, number]>;
  /** The directives that name rule ids, and every bare enable, in document order. suppress.ts applies them. */
  directives: Directive[];
  /** Directives that were not applied: one that cannot be read, or a mask when masks are off. */
  directiveIssues: DirectiveIssue[];
}

/**
 * A directive comment. With rule ids it suppresses the findings of those rules and hides nothing
 * from the linter; without ids, disable and disable-next-line mask their span from every rule
 * (maskMarkdown does that itself, so those two never appear here).
 */
export interface Directive {
  kind: 'disable' | 'enable' | 'disable-next-line';
  /** Empty only for an enable, which then closes every open disable. */
  ids: string[];
  /** The text after a colon: `<!-- slop-lint-disable LEX-03: quoted from the posting -->`. */
  reason?: string;
  /** Offsets of the comment, as [start, end). */
  start: number;
  end: number;
  /** For disable-next-line, the offsets of the line after the comment; absent on the last line. */
  nextLine?: [number, number];
}

export interface DirectiveIssue {
  kind: 'invalid' | 'mask-refused';
  start: number;
  end: number;
  why: string;
}

export interface MaskOptions {
  /** False refuses the directives without a rule id and reports each as an issue. True when left out. */
  mask?: boolean;
}

export const DISABLE = 'slop-lint-disable';
export const ENABLE = 'slop-lint-enable';
export const DISABLE_NEXT_LINE = 'slop-lint-disable-next-line';

const DIRECTIVE = /^(slop-lint-disable-next-line|slop-lint-disable|slop-lint-enable)(?:\s+([\s\S]*))?$/u;
/** The form of every rule id, built-in or custom: capitals and digits in two or more hyphenated parts. */
export const RULE_ID = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/u;

// The input is hostile: in none of these may two quantifiers share a run of spaces, nor may a match that starts
// at every [ or ![ of a line read on past the next one. Either costs the square of the line (test/security-line-time.test.ts).
const FENCE = /^[ \t]*(`{3,}(?!`)(?=[^`]*$)|~{3,})/u;
const TABLE_DELIMITER = /^[ \t]*(?:\|[ \t]*)?:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/u;
const HEADING = /^ {0,3}#{1,6}(?=[ \t]|$)[ \t]*/u;
const HEADING_CLOSE = /(?<![ \t])[ \t]+#+[ \t]*$/u;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/u;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/u;
const QUOTE = /^(?:[ \t]*>[ \t]?)+/u;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?(?=[ \t]|$)[ \t]*/u;
const LINK_DEFINITION = /^ {0,3}\[[^\]\n]+\]:[ \t]*\S.*$/u;
const INLINE_HTML = /<\/?[a-z][a-z0-9-]*(?:\s[^<>\n]*)?\/?>|<(?:https?|mailto):[^<>\s]+>/gu;
const IMAGE = /!\[(?:(?!!\[)[^\]\n])*\]\((?:(?!\]\()[^)\n])*\)/gu;
const LINK = /\[([^[\]\n]+)\](\((?:(?!\]\()[^)\n])*\)|\[[^[\]\n]*\])/gu;
const EMPHASIS = /\*\*|__|(?<![\p{L}\p{N}*\\])\*(?=[^\s*])|(?<=[^\s*\\])\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_\\])_(?=[^\s_])|(?<=[^\s_\\])_(?![\p{L}\p{N}_])/gu;
const ESCAPE = /\\(?=[!-/:-@[-`{-~])/gu;

interface Line {
  start: number;
  /** Offset of the line's last character plus one, before the newline and a CR before it. */
  end: number;
}

/** The lines of a document. A CRLF ending is left out of the line, so the block patterns read it as with LF. */
function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === '\n') {
      lines.push({ start, end: i > start && text[i - 1] === '\r' && i < text.length ? i - 1 : i });
      start = i + 1;
    }
  }
  return lines;
}

/**
 * Prepares a Markdown document for lint(). Fenced code blocks, tables, HTML comments,
 * inline HTML, inline code, images, link URLs (the link text stays), emphasis markers
 * and heading, quote and list markers are replaced by spaces. So is everything between
 * <!-- slop-lint-disable --> and <!-- slop-lint-enable -->, or to the end of the file
 * when the enable is missing, and the line after <!-- slop-lint-disable-next-line -->.
 * Directives inside a code block are code, not directives.
 *
 * A directive that names rule ids (<!-- slop-lint-disable LEX-03 -->) masks nothing: the
 * rules still read its text, and suppress.ts moves the findings of those rules aside.
 *
 * Indented code blocks are not recognized: a four-space indent is far more often a
 * list item's continuation in these documents, and reading it as code would hide prose.
 */
export function maskMarkdown(source: string, options: MaskOptions = {}): MarkdownView {
  const allowMask = options.mask ?? true;
  const out = source.split('');
  const mask = (start: number, end: number): void => {
    for (let i = start; i < end; i++) if (out[i] !== '\n') out[i] = ' ';
  };
  const current = (): string => out.join('');
  const lines = splitLines(source);
  const lineText = (l: Line): string => out.slice(l.start, l.end).join('');

  // Fenced code blocks: the fences and everything between them. An unclosed fence runs to the end.
  let fence: string | null = null;
  for (const line of lines) {
    const t = lineText(line);
    if (fence !== null) {
      mask(line.start, line.end);
      const close = FENCE.exec(t);
      if (close && close[1]?.[0] === fence[0] && (close[1]?.length ?? 0) >= fence.length && t.trim() === close[1]) fence = null;
      continue;
    }
    const open = FENCE.exec(t);
    if (open?.[1]) {
      fence = open[1];
      mask(line.start, line.end);
    }
  }

  // HTML comments, read as directives first. A directive ends at the comment's end.
  const lineIndexAt = (offset: number): number => {
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lines[mid]?.start ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  let disabledFrom: number | null = null;
  const regions: Array<[number, number]> = [];
  const directives: Directive[] = [];
  const directiveIssues: DirectiveIssue[] = [];
  // A comment written inside inline code is code: it is neither a directive nor a comment. The
  // spans are found here without masking; the inline pass below masks them.
  // A comment that opens inside a span is skipped, and the search goes on after that span.
  const codeSpans = maskInlineCode(current(), () => undefined);
  const commentSource = current();
  const comments: Array<{ index: number; end: number }> = [];
  let nextSpan = 0;
  let close = 0;
  for (let at = commentSource.indexOf('<!--'); at !== -1; ) {
    while ((codeSpans[nextSpan]?.[1] ?? Infinity) <= at) nextSpan++;
    const span = codeSpans[nextSpan];
    if (span && span[0] < at) {
      at = commentSource.indexOf('<!--', span[1]);
      continue;
    }
    // The next closing mark, looked for once however many openers come before it. Two characters on from
    // the opener, so <!--> and <!---> are whole comments, as in HTML.
    if (close !== -1 && close < at + 2) close = commentSource.indexOf('-->', at + 2);
    const end = close === -1 ? source.length : close + 3;
    // At the start of a line <!-- opens a block, which runs over blank lines, and to the end of the file when
    // nothing closes it. Inside a paragraph it needs its --> before the paragraph ends, or GitHub shows it as text.
    const opensLine = /^ {0,3}$/u.test(commentSource.slice(lines[lineIndexAt(at)]?.start ?? 0, at));
    const isComment = opensLine || (close !== -1 && !/\n[ \t]*\r?\n/u.test(commentSource.slice(at, end)));
    if (isComment) comments.push({ index: at, end });
    at = commentSource.indexOf('<!--', isComment ? end : at + 4);
  }
  for (const m of comments) {
    const { end } = m;
    const body = commentSource.slice(m.index, end).replace(/^<!--|-->$/gu, '').trim();
    regions.push([m.index, end]);
    const parsed = DIRECTIVE.exec(body);
    if (!parsed) continue;
    const name = parsed[1];
    const rest = (parsed[2] ?? '').trim();
    const kind: Directive['kind'] = name === DISABLE ? 'disable' : name === ENABLE ? 'enable' : 'disable-next-line';
    const next = lines[lineIndexAt(end) + 1];
    if (rest === '') {
      // No rule id: the mask that has always been here. An enable also closes the disables that name rules.
      if (kind === 'enable') {
        if (disabledFrom !== null) regions.push([disabledFrom, m.index]);
        disabledFrom = null;
        directives.push({ kind, ids: [], start: m.index, end });
      } else if (!allowMask) {
        directiveIssues.push({ kind: 'mask-refused', start: m.index, end, why: `${name} without a rule id hides its text from every rule, and the config turns that off` });
      } else if (kind === 'disable') {
        if (disabledFrom === null) disabledFrom = end;
      } else if (next) regions.push([next.start, next.end]);
      continue;
    }
    const colon = rest.indexOf(':');
    const ids = (colon === -1 ? rest : rest.slice(0, colon)).split(/[\s,]+/u).filter(Boolean);
    const reason = colon === -1 ? '' : rest.slice(colon + 1).trim();
    const bad = ids.find((id) => !RULE_ID.test(id));
    if (ids.length === 0 || bad !== undefined) {
      const why = bad === undefined ? `${name} has a reason and no rule id` : `"${bad}" is not a rule id`;
      directiveIssues.push({ kind: 'invalid', start: m.index, end, why });
      continue;
    }
    const directive: Directive = { kind, ids, start: m.index, end };
    if (reason !== '') directive.reason = reason;
    if (kind === 'disable-next-line' && next) directive.nextLine = [next.start, next.end];
    directives.push(directive);
  }
  if (disabledFrom !== null) regions.push([disabledFrom, source.length]);
  for (const [a, b] of regions) mask(a, b);

  // Tables: a row with a pipe, a delimiter row, and the rows with pipes that follow.
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = lines[i];
    const delimiter = lines[i + 1];
    if (!head || !delimiter) continue;
    const t = lineText(delimiter);
    if (!lineText(head).includes('|') || !t.includes('-') || !TABLE_DELIMITER.test(t) || !/\|/u.test(t + lineText(head))) continue;
    let j = i;
    while (j < lines.length) {
      const row = lines[j];
      if (!row || !lineText(row).includes('|') || lineText(row).trim() === '') break;
      mask(row.start, row.end);
      j++;
    }
    i = j - 1;
  }

  // Block markers. kinds[i] is what line i starts, or null when it continues the block above.
  const kinds: Array<Block['kind'] | 'blank' | null> = [];
  let previous: Block['kind'] | 'blank' = 'blank';
  let previousIndent = 0;
  // The last kind a line started (not null, not blank), kept as it goes instead of searched for.
  let lastStart: Block['kind'] | undefined;
  for (const line of lines) {
    let t = lineText(line);
    if (t.trim() === '') {
      kinds.push('blank');
      previous = 'blank';
      continue;
    }
    if (LINK_DEFINITION.test(t) || THEMATIC_BREAK.test(t) || (previous !== 'blank' && SETEXT.test(t))) {
      mask(line.start, line.end);
      kinds.push('blank');
      previous = 'blank';
      continue;
    }
    let kind: Block['kind'] | null = null;
    const quote = QUOTE.exec(t);
    if (quote) {
      mask(line.start, line.start + quote[0].length);
      kind = previous === 'quote' ? null : 'quote';
      t = lineText(line);
    }
    const heading = HEADING.exec(t);
    const item = LIST_ITEM.exec(t);
    if (heading) {
      mask(line.start, line.start + heading[0].length);
      const close = HEADING_CLOSE.exec(lineText(line));
      if (close) mask(line.start + close.index, line.end);
      kind = 'heading';
    } else if (item) {
      mask(line.start, line.start + item[0].length);
      kind = 'list';
      previousIndent = /^[ \t]*/u.exec(t)?.[0].length ?? 0;
    } else if (kind === null && previous === 'heading') {
      kind = 'paragraph';
    } else if (kind === null && previous === 'blank') {
      // After a blank line, an indented line continues the list item above it.
      const indent = /^[ \t]*/u.exec(t)?.[0].length ?? 0;
      kind = lastStart === 'list' && indent > previousIndent ? 'list' : 'paragraph';
    }
    kinds.push(kind);
    if (kind !== null) {
      previous = kind;
      lastStart = kind;
    }
  }

  // Inline spans, in an order where an earlier one hides what a later one would match.
  const maskAll = (re: RegExp): void => {
    for (const m of current().matchAll(re)) mask(m.index, m.index + m[0].length);
  };
  const code = maskInlineCode(current(), mask);
  maskAll(INLINE_HTML);
  maskAll(IMAGE);
  for (const m of current().matchAll(LINK)) {
    const label = m[1] ?? '';
    mask(m.index, m.index + 1);
    mask(m.index + 1 + label.length, m.index + m[0].length);
  }
  maskAll(EMPHASIS);
  maskAll(ESCAPE);

  const text = current();
  const blocks: Block[] = [];
  lines.forEach((line, i) => {
    const kind = kinds[i];
    if (kind === 'blank') return;
    if (kind === null && blocks.length > 0 && kinds[i - 1] !== 'blank') {
      const last = blocks[blocks.length - 1];
      if (last) last.end = line.end;
      return;
    }
    // A line after a blank that is not a continuation opens a paragraph (kind null only follows a block).
    blocks.push({ kind: kind ?? 'paragraph', start: line.start, end: line.end });
  });
  return { text, blocks: blocks.filter((b) => text.slice(b.start, b.end).trim() !== ''), code, directives, directiveIssues };
}

/** Code spans: a run of backticks up to the next run of the same length, on any line of the paragraph. */
function maskInlineCode(text: string, mask: (start: number, end: number) => void): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  const runs = [...text.matchAll(/`+/gu)];
  // The next run of the same length, found for every run in one pass from the last one back.
  const nextSame: number[] = [];
  const latest = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const length = runs[i]?.[0].length ?? 0;
    nextSame[i] = latest.get(length) ?? -1;
    latest.set(length, i);
  }
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    const closeAt = nextSame[i] ?? -1;
    const close = runs[closeAt];
    if (!open || !close) continue;
    if (/\n[ \t]*\n/u.test(text.slice(open.index, close.index))) continue;
    mask(open.index, close.index + close[0].length);
    spans.push([open.index, close.index + close[0].length]);
    i = closeAt;
  }
  return spans;
}

/**
 * Sentences of a masked document, split block by block, so a sentence never runs from
 * one list item, heading or paragraph into the next. In plain text a line that starts
 * in lowercase continues the sentence above it; in a list, that is the next item.
 *
 * A sentence that opens with inline code ("It runs. `lint` is pure.") would otherwise
 * be glued to the one before it: the code is masked, and the first word left is
 * lowercase. So a sentence also ends at terminal punctuation followed by a code span.
 */
export function blockSentences(view: MarkdownView): Span[] {
  const out: Span[] = [];
  const push = (start: number, end: number): void => {
    while (start < end && /\s/u.test(view.text[start] ?? '')) start++;
    while (end > start && /\s/u.test(view.text[end - 1] ?? '')) end--;
    if (start < end) out.push({ start, end, text: view.text.slice(start, end) });
  };
  // Blocks, sentences and code spans are all in order, so each span and each character is read once.
  let next = 0;
  for (const b of view.blocks) {
    for (const s of splitSentences(view.text.slice(b.start, b.end))) {
      let start = s.start + b.start;
      const end = s.end + b.start;
      let read = start;
      // What the text read so far ends in: terminal punctuation and closing marks, then spaces, or neither.
      let tail: 'closed' | 'spaced' | 'open' = 'open';
      for (let code = view.code[next]; code !== undefined && code[0] < end; code = view.code[++next]) {
        if (code[0] <= start) continue;
        for (; read < code[0]; read++) {
          const ch = view.text[read] ?? '';
          if (/\s/u.test(ch)) tail = tail === 'open' ? 'open' : 'spaced';
          else if (!(tail === 'closed' && '"”’»)'.includes(ch))) tail = '.!?…'.includes(ch) ? 'closed' : 'open';
        }
        if (tail !== 'spaced') continue;
        push(start, code[0]);
        start = code[0];
        tail = 'open';
      }
      push(start, end);
    }
  }
  return out;
}
