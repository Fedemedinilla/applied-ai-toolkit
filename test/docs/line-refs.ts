// Finds the `path:line` references of a Markdown doc and checks each one against the files git
// tracks. Outside fenced code, a reference takes one of three forms:
//
// - a path and a line or a range: `src/cli.ts:192`, `gateway/src/ports.ts:69-106`;
// - a short form, `:396` or `:17-64`, that continues the last reference before it on the same
//   line, or, with none before it, the last path the line names: in "**Tasks** (`src/tasks.ts`).
//   The five gateway tasks (`:21`)", the short form is line 21 of src/tasks.ts;
// - a relative link with a line anchor: [history.ts:52](grounded-assistant/src/history.ts#L52),
//   [:78](test/handler.test.ts#L78), or a range anchor #L12-L15.
//
// A path in prose resolves against the doc's folder first and then against the repository root,
// the way the docs write them: prose-rewriter/README.md says `src/cli.ts` and `gateway/src/ports.ts`.
// A link resolves against the doc's folder only, the way GitHub follows it.
// A path that names a tracked file in both places fails, since the reader cannot tell which.
//
// The check: the file is tracked, the line or range is inside it, a link's text that states a line
// or a file states its anchor's, and when a backticked name stands right before the reference, the
// line holds that name: a range's first line, or the line after the doc comment the range opens
// with. A named range whose declaration has a doc comment starts at that comment. "Right before"
// means only an opening parenthesis, a comma or the words "is in" stand between them, as in
// `printable()` (`src/cli.ts:192`), (`ONE_SLOT`, `src/prompt.ts:304`) or `rewrite()` is in
// `prose-rewriter/src/rewrite.ts:59`. A reference with no name before it gets the range check only.

import { posix } from 'node:path';

/** The extensions a referenced file may have. */
const EXT = 'tsx|ts|mts|cts|mjs|cjs|js|py|php|sql|sh|json|yaml|yml|toml|txt|md|html|css|astro';

/** A path to a file, with an optional line or range. Never inside a URL or a longer path. */
const PATH = new RegExp(String.raw`(?<![\w/.~@-])([\w.-]+(?:/[\w.-]+)*\.(?:${EXT}))(?![\w/-])(?::(\d+)(?:-(\d+))?(?![\d-]))?`, 'g');

/** A backticked short form, `:396` or `:17-64`. */
const SHORT = /`:(\d+)(?:-(\d+))?`/g;

/** An inline link. The text may hold one level of brackets. */
const LINK = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)\)/g;

/** What a link's text states when it states a line: `path:52`, `:78`, `:12-15`, backticks or not. */
const LABEL = new RegExp(String.raw`^\x60?([\w.-]+(?:/[\w.-]+)*\.(?:${EXT}))?:(\d+)(?:-(\d+))?\x60?$`);

/** A path with no line, as a link's whole text. */
const LABEL_PATH = new RegExp(String.raw`^\x60?([\w.-]+(?:/[\w.-]+)*\.(?:${EXT}))\x60?$`);

/** The backticked name right before a reference, and what stands between them. */
const NAME_BEFORE = /`([^`]+)`(?:\s*\(\s*|\s*,\s*|\s+is in\s+)$/;

/** An identifier as the docs write one: `name`, `name()`, `name(args)` or `Type.member`. */
const IDENTIFIER = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\(.*\))?$/s;

/** Anything that looks like a reference, to catch a form the parser above does not read. */
const LOOKS_LIKE = /\.[A-Za-z][A-Za-z0-9]{0,5}(?::\d|#L\d)|`:\d|\[:\d/g;

export type RefKind = 'path' | 'short' | 'link';

export interface Ref {
  readonly doc: string;
  /** The doc's line, from 1. */
  readonly line: number;
  /** The reference as written. */
  readonly text: string;
  readonly kind: RefKind;
  /** The path as written, or for a short form the path it continues; null when none comes before it. */
  readonly path: string | null;
  /** A link resolves against the doc's folder only; prose also against the repository root. */
  readonly linked: boolean;
  readonly from: number;
  readonly to: number;
  /** The name that stands right before the reference, or null. */
  readonly name: string | null;
  /** What a link's text states: a path, a line, both or neither. */
  readonly label: { readonly path: string | null; readonly from: number | null; readonly to: number | null } | null;
  /** The columns of the doc's line the reference spans, from 0, end excluded. */
  readonly span: readonly [number, number];
}

/** The doc's lines with every fenced code block blanked, so line numbers stay as they are. */
export function proseLines(markdown: string): string[] {
  let fence: { char: string; length: number } | null = null;
  return markdown.split('\n').map((line) => {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence === null) {
      if (m !== null && !(m[1]?.startsWith('`') === true && (m[2] ?? '').includes('`'))) {
        fence = { char: (m[1] ?? '')[0] ?? '`', length: (m[1] ?? '').length };
        return '';
      }
      return line;
    }
    if (m !== null && (m[1] ?? '')[0] === fence.char && (m[1] ?? '').length >= fence.length && (m[2] ?? '').trim() === '') fence = null;
    return '';
  });
}

/** The name a backticked code span gives, or null when it is no identifier (a path, a phrase, a value). */
export function identifier(code: string): string | null {
  if (code.includes('/') || new RegExp(String.raw`\.(?:${EXT})$`).test(code)) return null;
  const m = IDENTIFIER.exec(code);
  if (m === null) return null;
  // Of `Type.member`, the line holds the member; of `name(args)`, the name.
  return (m[1] ?? '').split('.').at(-1) ?? null;
}

/** The name that stands right before column `open` of a line, if any. */
export function nameBefore(line: string, open: number): string | null {
  const m = NAME_BEFORE.exec(line.slice(0, open));
  return m === null ? null : identifier(m[1] ?? '');
}

function relative(href: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('/') && !href.startsWith('#');
}

/** Every reference of a doc, in reading order. */
export function findRefs(doc: string, markdown: string): Ref[] {
  const out: Ref[] = [];
  proseLines(markdown).forEach((line, i) => {
    interface Hit {
      readonly start: number;
      readonly end: number;
      readonly make: (last: { path: string; linked: boolean } | null) => Ref | null;
      readonly file?: { path: string; linked: boolean };
    }
    const hits: Hit[] = [];
    // Links first: their target is not read again as a path, and a link with a line anchor is one
    // reference, however its text is written.
    let masked = line;
    for (const m of line.matchAll(LINK)) {
      const start = m.index;
      const end = start + m[0].length;
      const label = m[1] ?? '';
      const href = m[2] ?? '';
      const anchor = /^([^#]+)#L(\d+)(?:-L?(\d+))?$/.exec(href);
      if (anchor === null || !relative(href)) {
        // Only the target is masked: the text of a link with no line anchor is prose.
        const at = start + 1 + label.length;
        masked = masked.slice(0, at) + ' '.repeat(end - at) + masked.slice(end);
        continue;
      }
      masked = masked.slice(0, start) + ' '.repeat(end - start) + masked.slice(end);
      const path = anchor[1] ?? '';
      const from = Number(anchor[2]);
      const to = anchor[3] === undefined ? from : Number(anchor[3]);
      const stated = LABEL.exec(label);
      const named = stated === null ? LABEL_PATH.exec(label) : null;
      const parsed =
        stated !== null
          ? { path: stated[1] ?? null, from: Number(stated[2]), to: stated[3] === undefined ? Number(stated[2]) : Number(stated[3]) }
          : named !== null
            ? { path: named[1] ?? null, from: null, to: null }
            : null;
      hits.push({
        start,
        end,
        file: { path, linked: true },
        make: () => ({ doc, line: i + 1, text: m[0], kind: 'link', path, linked: true, from, to, name: nameBefore(line, start), label: parsed, span: [start, end] }),
      });
    }
    for (const m of masked.matchAll(PATH)) {
      const start = m.index;
      const end = start + m[0].length;
      const path = m[1] ?? '';
      if (m[2] === undefined) {
        hits.push({ start, end, file: { path, linked: false }, make: () => null });
        continue;
      }
      const from = Number(m[2]);
      const to = m[3] === undefined ? from : Number(m[3]);
      const open = line[start - 1] === '`' ? start - 1 : start;
      hits.push({
        start,
        end,
        file: { path, linked: false },
        make: () => ({ doc, line: i + 1, text: m[0], kind: 'path', path, linked: false, from, to, name: nameBefore(line, open), label: null, span: [start, end] }),
      });
    }
    for (const m of masked.matchAll(SHORT)) {
      const start = m.index;
      const end = start + m[0].length;
      const from = Number(m[1]);
      const to = m[2] === undefined ? from : Number(m[2]);
      hits.push({
        start,
        end,
        make: (last) => ({
          doc,
          line: i + 1,
          text: m[0].slice(1, -1),
          kind: 'short',
          path: last?.path ?? null,
          linked: last?.linked ?? false,
          from,
          to,
          name: nameBefore(line, start),
          label: null,
          span: [start, end],
        }),
      });
    }
    hits.sort((a, b) => a.start - b.start);
    // A short form continues the last reference before it on the line. With none before it, it
    // continues the last path named, as in **Tasks** (`src/tasks.ts`). The five tasks (`:21`).
    let lastRef: { path: string; linked: boolean } | null = null;
    let lastPath: { path: string; linked: boolean } | null = null;
    for (const hit of hits) {
      const ref = hit.make(lastRef ?? lastPath);
      if (ref !== null) out.push(ref);
      if (hit.file !== undefined) {
        lastPath = hit.file;
        if (ref !== null) lastRef = hit.file;
      }
    }
  });
  return out;
}

export interface Unread {
  readonly doc: string;
  readonly line: number;
  readonly text: string;
}

/**
 * What looks like a reference on a prose line and is part of none that findRefs() read: a form it
 * does not know, such as an extension it does not list or a link to an absolute URL. Nothing is
 * skipped in silence.
 */
export function unreadRefs(doc: string, markdown: string, refs: readonly Ref[]): Unread[] {
  const out: Unread[] = [];
  proseLines(markdown).forEach((line, i) => {
    const spans = refs.filter((r) => r.doc === doc && r.line === i + 1).map((r) => r.span);
    for (const m of line.matchAll(LOOKS_LIKE)) {
      if (spans.some(([a, b]) => m.index >= a && m.index < b)) continue;
      out.push({ doc, line: i + 1, text: line.slice(Math.max(0, m.index - 40), m.index + 12) });
    }
  });
  return out;
}

export interface Files {
  /** Whether git tracks the file, by its path from the repository root. */
  readonly tracked: (path: string) => boolean;
  /** The file's lines; the empty string after a final line break is not a line. */
  readonly lines: (path: string) => readonly string[];
}

/**
 * The files a path can name from a doc, from the repository root: the doc's folder first, then the
 * root. A link names only the first, the way GitHub follows it.
 */
export function candidates(doc: string, path: string, linked: boolean): string[] {
  const dir = posix.dirname(doc);
  const all = linked ? [posix.join(dir, path)] : [posix.join(dir, path), posix.normalize(path)];
  return [...new Set(all)].filter((c) => c !== '..' && !c.startsWith('../'));
}

/** The tracked file a path names from a doc, or null when it names none. */
export function resolve(doc: string, path: string, linked: boolean, files: Files): string | null {
  return candidates(doc, path, linked).find((c) => files.tracked(c)) ?? null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What is wrong with a reference, or nothing. */
export function checkRef(ref: Ref, files: Files): string[] {
  if (ref.path === null) return ['continues no file: nothing before it on its line names one'];
  const named = candidates(ref.doc, ref.path, ref.linked);
  const found = named.filter((c) => files.tracked(c));
  const file = found[0];
  if (file === undefined) return [`git tracks no file at ${named.join(' or ') || ref.path}`];
  // A path that names a file under the doc's folder and another at the root leaves the reader to
  // guess which one is meant.
  if (found.length > 1) return [`names two files, ${found.join(' and ')}`];
  const problems: string[] = [];
  if (ref.label !== null) {
    const { path, from, to } = ref.label;
    if (path !== null && resolve(ref.doc, path, false, files) !== file) problems.push(`its text names ${path}, its target ${file}`);
    if (from !== null && (from !== ref.from || to !== ref.to)) problems.push(`its text states line ${from}${to === from ? '' : `-${to}`}, its anchor line ${ref.from}${ref.to === ref.from ? '' : `-${ref.to}`}`);
  }
  const lines = files.lines(file);
  const range = ref.from === ref.to ? `line ${ref.from}` : `lines ${ref.from}-${ref.to}`;
  if (ref.from < 1 || ref.to < ref.from) return [...problems, `${range} of ${file} is no range`];
  if (ref.to > lines.length) return [...problems, `${range} of ${file} is past its end (${lines.length} lines)`];
  if (ref.name !== null) {
    // A range starts where the name is declared, or at the doc comment right above it. Taking any
    // line of the range would pass a range that moved by one line, since it still holds the name.
    const at = ref.from === ref.to ? ref.from : declarationLine(lines, ref.from, ref.to);
    const where = ref.from === ref.to ? `${file}:${ref.from}` : `the ${at === ref.from ? 'first line' : 'line after the doc comment'} of ${file}:${ref.from}-${ref.to}`;
    if (at > ref.to) problems.push(`\`${ref.name}\` is not on ${file}:${ref.from}-${ref.to}, which holds only a doc comment`);
    else if (!new RegExp(String.raw`(?<![\w$])${escape(ref.name)}(?![\w$])`).test(lines[at - 1] ?? '')) {
      problems.push(`\`${ref.name}\` is not on ${where}, which reads "${(lines[at - 1] ?? '').trim().slice(0, 80)}"`);
    } else if (ref.from !== ref.to && at === ref.from) {
      // A range that starts on its declaration, right below its doc comment, would still pass after
      // the code moved down by the comment's length: it would open with the comment, and the line
      // after the comment holds the name. So such a range starts at its doc comment.
      const open = docCommentAbove(lines, ref.from);
      if (open !== null) problems.push(`\`${ref.name}\` is on the first line of ${file}:${ref.from}-${ref.to}, which starts below its doc comment; start the range at line ${open}`);
    }
  }
  return problems;
}

/**
 * The line a doc comment opens on when that comment closes on the line right above `from`, or null.
 * Every line of the comment starts with its opening, a `*` or its close, so a code line that ends
 * with a comment is none.
 */
export function docCommentAbove(lines: readonly string[], from: number): number | null {
  if (!(lines[from - 2] ?? '').trimEnd().endsWith('*/')) return null;
  for (let n = from - 1; n >= 1; n--) {
    const text = (lines[n - 1] ?? '').trimStart();
    if (text.startsWith('/*')) return text.startsWith('/**') ? n : null;
    if (!text.startsWith('*')) return null;
  }
  return null;
}

/** The line of a range that names what it declares: its first, or the first after the doc comment it opens with. */
export function declarationLine(lines: readonly string[], from: number, to: number): number {
  if (!(lines[from - 1] ?? '').trimStart().startsWith('/**')) return from;
  for (let n = from; n <= to; n++) if ((lines[n - 1] ?? '').includes('*/')) return n + 1;
  return to + 1;
}

/** One line per problem, as a failing test prints it: where the reference is, then what is wrong. */
export function describeProblem(ref: Ref, problem: string): string {
  return `${ref.doc}:${ref.line} ${ref.text}: ${problem}`;
}
