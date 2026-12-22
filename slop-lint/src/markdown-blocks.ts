/**
 * Where the fenced code blocks and the comment blocks of a Markdown document start and end, and which
 * lines are one run of inline text. It follows the block structure of CommonMark 0.31.2
 * (https://spec.commonmark.org/0.31.2/), because a line that looks like an opener is one only in its
 * place: ``` is text when it is indented four spaces, inside a comment or in an HTML block, and it ends
 * with the list item or the quote it stands in. An opener read where there is none hides the rest of
 * the file from every rule.
 *
 * The input is hostile: each line is read a fixed number of times, however deep the blocks are
 * (test/security-document-time.test.ts).
 */
export interface Line {
  start: number;
  /** Offset of the line's last character plus one, before the newline and a CR before it. */
  end: number;
}

export interface BlockScan {
  /** The code blocks, fences included, one entry per line as [start, end). */
  fenced: Array<[number, number]>;
  /** The comments that open a block, each to the end of its --> or of the block, as [start, end). */
  comments: Array<[number, number]>;
  /** A number per line. Two lines with the same one belong to the same paragraph, heading or HTML block. */
  runs: number[];
}

const FENCE = /^(`{3,}(?!`)(?=[^`]*$)|~{3,})/u;
const FENCE_CLOSE = /^(`{3,}|~{3,})[ \t]*$/u;
const MARKER = /^(?:[-*+]|(\d{1,9})[.)])(?=[ \t]|$)/u;
const HEADING = /^#{1,6}(?=[ \t]|$)/u;
const SETEXT = /^(?:=+|-+)[ \t]*$/u;
/** The HTML blocks of section 4.6 that a line can end, and what ends them. The comment, kind 2, is read apart. */
const HTML_TO_MARK: ReadonlyArray<[RegExp, RegExp]> = [
  [/^<(?:script|pre|style|textarea)(?=[\s>]|$)/iu, /<\/(?:script|pre|style|textarea)>/iu],
  [/^<\?/u, /\?>/u],
  [/^<!\[CDATA\[/u, /\]\]>/u],
  [/^<![a-z]/iu, />/u],
];
/** The two kinds that a blank line ends. The second, any other tag alone on its line, does not interrupt a paragraph. */
const HTML_TO_BLANK =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=\s|\/?>|$)/iu;
const HTML_TAG_ALONE = /^<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?>[ \t]*$/iu;

/** A quote among the containers; a list item is the width of its marker and the space after it, always 2 or more. */
const QUOTE = 0;

export function scanBlocks(source: string, lines: readonly Line[]): BlockScan {
  const fenced: BlockScan['fenced'] = [];
  const comments: BlockScan['comments'] = [];
  const runs: number[] = [];
  /** The quotes and list items that are open, from the outermost in. */
  const containers: number[] = [];
  /** The index of the innermost quote, or -1. A blank line closes that one and leaves the list items open. */
  let lastQuote = -1;
  let run = 0;
  let paragraph = false;
  let indentedCode = false;
  /** The last line was a list marker with nothing after it: a blank line now closes that item. */
  let bareItem = false;
  let fence: string | null = null;
  let commentFrom: number | null = null;
  /** The HTML block that is open: what ends it, or 'blank'. */
  let html: RegExp | 'blank' | null = null;

  for (const line of lines) {
    const t = source.slice(line.start, line.end);
    let at = 0;
    /** The column of `at`, with tab stops of 4, and the column where the content of the container starts. */
    let column = 0;
    let base = 0;
    const skipSpaces = (): void => {
      for (; t[at] === ' ' || t[at] === '\t'; at++) column += t[at] === '\t' ? 4 - (column % 4) : 1;
    };
    const enterQuote = (): void => {
      at++;
      column++;
      base = t[at] === ' ' || t[at] === '\t' ? column + 1 : column;
      skipSpaces();
    };
    const closeTo = (depth: number): void => {
      containers.length = depth;
      if (lastQuote >= depth) lastQuote = containers.lastIndexOf(QUOTE);
      paragraph = false;
      indentedCode = false;
    };
    /** Starts a block of its own, which no line above it runs into. */
    const startRun = (): void => {
      run++;
      paragraph = false;
      indentedCode = false;
    };

    skipSpaces();
    let depth = 0;
    for (; depth < containers.length; depth++) {
      const width = containers[depth] ?? QUOTE;
      if (at === t.length) {
        // Blank from here: every list item goes on, and the next quote does not.
        depth = lastQuote < depth ? containers.length : containers.indexOf(QUOTE, depth);
        break;
      }
      if (width === QUOTE) {
        if (column - base > 3 || t[at] !== '>') break;
        enterQuote();
      } else if (column - base >= width) base += width;
      else break;
    }
    const inside = depth === containers.length;

    // A block that hides text ends with its container, whether or not its own end came.
    if (!inside) {
      fence = null;
      html = null;
      if (commentFrom !== null) comments.push([commentFrom, line.start]);
      commentFrom = null;
    }
    if (fence !== null) {
      fenced.push([line.start, line.end]);
      runs.push(run);
      const close = column - base <= 3 ? FENCE_CLOSE.exec(t.slice(at))?.[1] : undefined;
      if (close !== undefined && close[0] === fence[0] && close.length >= fence.length) fence = null;
      continue;
    }
    if (html === 'blank' && at === t.length) html = null;
    const wasHtml = html !== null;
    if (html instanceof RegExp && commentFrom === null && html.test(t)) html = null;
    if (commentFrom === null && at === t.length && !wasHtml) {
      if (!inside) closeTo(depth);
      if (bareItem && inside) closeTo(containers.length - 1);
      bareItem = false;
      startRun();
      runs.push(run);
      continue;
    }

    if (commentFrom === null && !wasHtml) {
      let opened = false;
      const rel = (): number => column - base;
      if (paragraph && inside && rel() <= 3 && SETEXT.test(t.slice(at))) {
        // The underline of a heading, which ends the paragraph above it.
        runs.push(run);
        paragraph = false;
        continue;
      }
      const ruleFrom = thematicFrom(t);
      const isRule = (): boolean => at >= ruleFrom && t.slice(at).replace(/[ \t]/gu, '').length >= 3;
      const open = (width: number): void => {
        if (!opened && !inside) closeTo(depth);
        startRun();
        opened = true;
        if (width === QUOTE) lastQuote = containers.length;
        containers.push(width);
        bareItem = false;
      };
      while (at < t.length && rel() <= 3) {
        if (t[at] === '>') {
          open(QUOTE);
          enterQuote();
          continue;
        }
        const marker = MARKER.exec(t.slice(at, at + 11));
        if (!marker || isRule()) break;
        const from = rel();
        const size = marker[0].length;
        const before = { at, column };
        at += size;
        column += size;
        const after = column;
        skipSpaces();
        const bare = at === t.length;
        // Inside a paragraph, an empty item or one that does not count from 1 is text.
        if (paragraph && inside && !opened && (bare || (marker[1] !== undefined && Number(marker[1]) !== 1))) {
          ({ at, column } = before);
          break;
        }
        const spaces = bare || column - after > 4 ? 1 : column - after;
        open(from + size + spaces);
        base += from + size + spaces;
        bareItem = bare;
      }
      if (at === t.length) {
        startRun();
        runs.push(run);
        continue;
      }
      if (!opened) bareItem = false;

      const rest: string = t.slice(at);
      const inParagraph = paragraph && !opened;
      if (rel() > 3) {
        if (!inParagraph && !(indentedCode && inside && !opened)) {
          if (!opened && !inside) closeTo(depth);
          startRun();
          indentedCode = true;
        }
        runs.push(run);
        continue;
      }
      const code = FENCE.exec(rest)?.[1];
      const toMark = HTML_TO_MARK.find(([start]) => start.test(rest));
      const isComment = rest.startsWith('<!--');
      const toBlank = HTML_TO_BLANK.test(rest) || (!inParagraph && HTML_TAG_ALONE.test(rest));
      const alone = code !== undefined || HEADING.test(rest) || isRule();
      if (!alone && !toMark && !isComment && !toBlank) {
        // Text: it goes on with the paragraph above, even from outside its container, or starts one.
        if (!inParagraph) {
          if (!opened && !inside) closeTo(depth);
          startRun();
          paragraph = true;
        }
        runs.push(run);
        continue;
      }
      if (!opened && !inside) closeTo(depth);
      startRun();
      if (code !== undefined) {
        fence = code;
        fenced.push([line.start + at, line.end]);
      }
      if (toMark && !toMark[1].test(rest)) html = toMark[1];
      if (toBlank) html = 'blank';
      if (isComment) commentFrom = line.start + at;
    } else if (commentFrom === null && t.startsWith('<!--', at)) commentFrom = line.start + at;

    runs.push(run);
    if (commentFrom !== null) {
      // Two characters on from its opener, so <!--> and <!---> are whole comments.
      const close = t.indexOf('-->', Math.max(0, commentFrom + 2 - line.start));
      if (close !== -1) {
        comments.push([commentFrom, line.start + close + 3]);
        commentFrom = null;
      }
    }
  }
  if (commentFrom !== null) comments.push([commentFrom, source.length]);
  return { fenced, comments, runs };
}

/** Where the end of a line that holds only one marker character and spaces starts: a thematic break if it has three. */
function thematicFrom(t: string): number {
  let mark = '';
  let i = t.length;
  for (; i > 0; i--) {
    const ch = t[i - 1] ?? '';
    if (ch === ' ' || ch === '\t') continue;
    if (!'-*_'.includes(ch) || (mark !== '' && ch !== mark)) break;
    mark = ch;
  }
  return i;
}
