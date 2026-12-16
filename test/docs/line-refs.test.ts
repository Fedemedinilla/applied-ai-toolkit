// Every `path:line` reference in a doc a reader opens, the files `npm run lint:docs` checks, points
// at a line inside a file git tracks. When a backticked name stands right before it, the line or
// range holds that name. CLAUDE.md asks that a README's references be re-pointed by content when
// code moves; this test fails the pull request that forgets. line-refs.ts says how a reference is
// read and what "right before" means.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkRef, describeProblem, findRefs, identifier, nameBefore, proseLines, unreadRefs, type Files, type Ref } from './line-refs.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The tracked files the lint:docs script names, its globs expanded the way the shell does. */
function lintedDocs(): string[] {
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>;
  const patterns = (scripts['lint:docs'] ?? '').split(/\s+/).filter((arg) => arg.endsWith('.md'));
  const out = execFileSync('git', ['ls-files', '-z', '--', ...patterns.map((p) => `:(glob)${p}`)], { cwd: ROOT, encoding: 'utf8' });
  return out.split('\0').filter(Boolean);
}

/** A file's lines; the empty string after a final line break is not a line. */
const toLines = (text: string): string[] => {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
};

interface NotARef {
  readonly doc: string;
  /** The text as written, as findRefs() reports it. */
  readonly text: string;
  /** The start of the problem it excuses, so it excuses no other. */
  readonly problem: string;
  readonly reason: string;
}

/**
 * What reads as a reference and is none, each with its reason. A drifted reference never goes
 * here: re-point it by content. An entry that matches no problem fails the last test, so the entry
 * goes when its doc changes.
 */
const NOT_REFS: readonly NotARef[] = [
  // "The endpoint is kept in its parsed form (lower-case host, no `:443`)": the default HTTPS port.
  { doc: 'apps/push-lab/README.md', text: ':443', problem: 'continues no file', reason: 'a port, not a line' },
  // "plus `:1`, `:2` for the same violation repeated in one file": a SARIF fingerprint's suffix.
  { doc: 'import-fences/README.md', text: ':1', problem: 'continues no file', reason: 'a fingerprint suffix, not a line' },
  { doc: 'import-fences/README.md', text: ':2', problem: 'continues no file', reason: 'a fingerprint suffix, not a line' },
];

const tree = (files: Record<string, string>): Files => ({
  tracked: (path) => path in files,
  lines: (path) => toLines(files[path] ?? ''),
});

const brief = (refs: readonly Ref[]) => refs.map((r) => `${r.line} ${r.kind} ${r.path ?? '-'} ${r.from}-${r.to} ${r.name ?? '-'}`);

describe('reading a reference', () => {
  it('finds a path with a line or a range, and the short forms that continue it on its line', () => {
    const md = ['`build()` (`src/a.ts:12`) and `run()` (`:30-34`).', 'Then `:7`, with no file before it.', 'See src/b.py:3, and `x.sql:9`.'].join('\n');
    expect(brief(findRefs('pkg/README.md', md))).toEqual(['1 path src/a.ts 12-12 build', '1 short src/a.ts 30-34 run', '2 short - 7-7 -', '3 path src/b.py 3-3 -', '3 path x.sql 9-9 -']);
  });

  it('continues the last reference of the line, or with none before it, the last path named', () => {
    const md = ['**Facts** (`src/facts.ts`). `extract()` (`src/facts.ts:622`), a domain of `src/tlds.ts`, `factReport()` (`:1094`).', '**Tasks** (`src/tasks.ts`). The tasks (`:21`).'].join('\n');
    expect(brief(findRefs('d.md', md))).toEqual(['1 path src/facts.ts 622-622 extract', '1 short src/facts.ts 1094-1094 factReport', '2 short src/tasks.ts 21-21 -']);
  });

  it('reads a link with a line anchor as one reference, and the text of any other link as prose', () => {
    const md = '([g/src/h.ts:52](g/src/h.ts#L52), [:78](g/t.ts#L78), [range](g/t.ts#L5-L9)) and [a.ts](a.ts) and [src/c.ts:4](https://x.dev/c)';
    const refs = findRefs('SECURITY.md', md);
    expect(brief(refs)).toEqual(['1 link g/src/h.ts 52-52 -', '1 link g/t.ts 78-78 -', '1 link g/t.ts 5-9 -', '1 path src/c.ts 4-4 -']);
    expect(refs.map((r) => r.label)).toEqual([{ path: 'g/src/h.ts', from: 52, to: 52 }, { path: null, from: 78, to: 78 }, null, null]);
  });

  it('skips fenced code, and keeps the line numbers of the rest', () => {
    const md = ['```text', 'web/a.ts:1:1  forbidden-import', '```', '~~~~', '```', 'b.ts:2', '~~~~', '`c.ts:3`'].join('\n');
    expect(proseLines(md)).toEqual(['', '', '', '', '', '', '', '`c.ts:3`']);
    expect(brief(findRefs('d.md', md))).toEqual(['8 path c.ts 3-3 -']);
  });

  it('reports what looks like a reference and is none of the forms it reads', () => {
    const md = ['`a.vue:12`, [x](https://github.com/o/r/blob/main/a.ts#L3), [:4](a.ts) and `:5`.', '`a.ts:1` and `:2` are read.'].join('\n');
    const refs = findRefs('d.md', md);
    expect(unreadRefs('d.md', md, refs).map((u) => u.line)).toEqual([1, 1, 1]);
    expect(brief(refs)).toEqual(['1 short - 5-5 -', '2 path a.ts 1-1 -', '2 short a.ts 2-2 -']);
  });

  it('takes as the name a backticked identifier right before the reference, in the forms the docs use', () => {
    const line = (before: string) => nameBefore(`${before}\``, before.length);
    expect(line('`printable()` (')).toBe('printable');
    expect(line('(`ONE_SLOT`, ')).toBe('ONE_SLOT');
    expect(line('| `STAGE_MAX_TOKENS`, ')).toBe('STAGE_MAX_TOKENS');
    expect(line('`rewrite()` is in ')).toBe('rewrite');
    expect(line('`gate()` against the baseline (')).toBeNull();
    expect(line('built only in `cli.ts` (')).toBeNull();
    expect(line('(`src/rubric.ts:38`, ')).toBeNull();
    expect(identifier('rewrite(input, { gateway })')).toBe('rewrite');
    expect(identifier('RewriteOptions.strategy')).toBe('strategy');
    expect(identifier('~/.applied-ai-toolkit/eval-spend.json')).toBeNull();
    expect(identifier('[COMPLETAR: ...]')).toBeNull();
  });
});

describe('checking a reference', () => {
  const files = tree({
    'pkg/src/a.ts': 'line one\nexport function build() {\n  return 1;\n}\n',
    'gateway/src/b.ts': 'export const LIMIT = 2;\n',
    'pkg/gateway/src/b.ts': 'x\n',
    'other/a.ts': 'y\n',
    'pkg/src/c.ts': '/** Makes it. */\nexport function make() {\n  return 2;\n}\n',
    'pkg/src/e.ts': '/**\n * Kept.\n */\nexport const KEEP = 3;\n// moved\nexport function late() {}\n',
  });
  const problems = (doc: string, md: string) => findRefs(doc, md).flatMap((ref) => checkRef(ref, files).map((p) => describeProblem(ref, p)));

  it('passes a line that holds the name, and a range whose first line does, or the line after its doc comment', () => {
    expect(problems('pkg/README.md', '`build()` (`src/a.ts:2`), `build()` (`:2-4`), (`LIMIT`, `../gateway/src/b.ts:1`)')).toEqual([]);
    expect(problems('pkg/README.md', '`make()` (`src/c.ts:1-4`), (`KEEP`, `src/e.ts:1-4`)')).toEqual([]);
  });

  it('fails a named range moved by one line, though one of its lines still holds the name', () => {
    expect(problems('pkg/README.md', '`build()` (`src/a.ts:1-4`), (`KEEP`, `src/e.ts:1-3`), (`late()`, `src/e.ts:1-6`)')).toEqual([
      'pkg/README.md:1 src/a.ts:1-4: `build` is not on the first line of pkg/src/a.ts:1-4, which reads "line one"',
      'pkg/README.md:1 src/e.ts:1-3: `KEEP` is not on pkg/src/e.ts:1-3, which holds only a doc comment',
      'pkg/README.md:1 src/e.ts:1-6: `late` is not on the line after the doc comment of pkg/src/e.ts:1-6, which reads "export const KEEP = 3;"',
    ]);
  });

  it('fails a named range that starts below its doc comment, since a shift by the comment length would pass it', () => {
    expect(problems('pkg/README.md', '`make()` (`src/c.ts:2-4`), (`KEEP`, `src/e.ts:4-5`), `make()` (`src/c.ts:2`), `build()` (`src/a.ts:2-4`)')).toEqual([
      'pkg/README.md:1 src/c.ts:2-4: `make` is on the first line of pkg/src/c.ts:2-4, which starts below its doc comment; start the range at line 1',
      'pkg/README.md:1 src/e.ts:4-5: `KEEP` is on the first line of pkg/src/e.ts:4-5, which starts below its doc comment; start the range at line 1',
    ]);
    const plain = tree({ 'pkg/src/p.ts': '/* Not a doc comment. */\nexport function plain() {}\nrun(); /** trailing */\nexport const AFTER = 5;\nexport const END = 6;\n' });
    const md = '`plain()` (`src/p.ts:2-3`), (`AFTER`, `src/p.ts:4-5`)';
    expect(findRefs('pkg/README.md', md).flatMap((ref) => checkRef(ref, plain))).toEqual([]);
  });

  it('checks only the file and the range when no name stands right before the reference', () => {
    expect(problems('pkg/README.md', 'It returns one (`src/a.ts:3`).')).toEqual([]);
  });

  it('names the doc line, the reference and what the line reads when the name is not on it', () => {
    expect(problems('pkg/README.md', '`build()` (`src/a.ts:3`)')).toEqual(['pkg/README.md:1 src/a.ts:3: `build` is not on pkg/src/a.ts:3, which reads "return 1;"']);
  });

  it('fails a missing file, a line past the end, a reversed range and a short form with no file', () => {
    expect(problems('pkg/README.md', '`src/z.ts:1`, `src/a.ts:5`, `src/a.ts:3-2`.\nThen `:4`.')).toEqual([
      'pkg/README.md:1 src/z.ts:1: git tracks no file at pkg/src/z.ts or src/z.ts',
      'pkg/README.md:1 src/a.ts:5: line 5 of pkg/src/a.ts is past its end (4 lines)',
      'pkg/README.md:1 src/a.ts:3-2: lines 3-2 of pkg/src/a.ts is no range',
      'pkg/README.md:2 :4: continues no file: nothing before it on its line names one',
    ]);
  });

  it('fails a path that names a file under the doc folder and another at the root', () => {
    expect(problems('pkg/README.md', '`gateway/src/b.ts:1`')).toEqual(['pkg/README.md:1 gateway/src/b.ts:1: names two files, pkg/gateway/src/b.ts and gateway/src/b.ts']);
  });

  it('resolves a link against the doc folder only, and fails a text that states another line or file', () => {
    expect(problems('pkg/README.md', '[src/a.ts:2](src/a.ts#L2), [:2](../gateway/src/b.ts#L1), [a.ts:1](../other/a.ts#L1), [x](gateway/src/b.ts#L1)')).toEqual([
      'pkg/README.md:1 [:2](../gateway/src/b.ts#L1): its text states line 2, its anchor line 1',
      'pkg/README.md:1 [a.ts:1](../other/a.ts#L1): its text names a.ts, its target other/a.ts',
    ]);
  });
});

describe('the docs', () => {
  const tracked = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean));
  const cache = new Map<string, string[]>();
  const files: Files = {
    tracked: (path) => tracked.has(path),
    lines: (path) => {
      let lines = cache.get(path);
      if (lines === undefined) cache.set(path, (lines = toLines(readFileSync(join(ROOT, path), 'utf8'))));
      return lines;
    },
  };
  const docs = lintedDocs().map((doc) => ({ doc, markdown: readFileSync(join(ROOT, doc), 'utf8') }));
  const refs = docs.flatMap(({ doc, markdown }) => findRefs(doc, markdown));
  const found = refs.flatMap((ref) => checkRef(ref, files).map((problem) => ({ ref, problem })));
  const excuses = (e: NotARef, f: (typeof found)[number]) => e.doc === f.ref.doc && e.text === f.ref.text && f.problem.startsWith(e.problem);

  it('reads the references of the lint:docs list, prose and links alike', () => {
    expect(docs.map((d) => d.doc)).toEqual(expect.arrayContaining(['README.md', 'SECURITY.md', 'prose-rewriter/README.md']));
    expect(refs.length).toBeGreaterThan(150);
    expect(refs.filter((r) => r.doc === 'SECURITY.md' && r.kind === 'link').length).toBeGreaterThan(40);
    expect(refs.filter((r) => r.name !== null).length).toBeGreaterThan(80);
  });

  it('leaves nothing that looks like a reference unread', () => {
    expect(docs.flatMap(({ doc, markdown }) => unreadRefs(doc, markdown, refs))).toEqual([]);
  });

  it('points every reference inside a tracked file, at a line that holds the name right before it', () => {
    const left = found.filter((f) => !NOT_REFS.some((e) => excuses(e, f)));
    expect(left.map((f) => describeProblem(f.ref, f.problem))).toEqual([]);
  });

  it('keeps no entry in NOT_REFS that excuses nothing', () => {
    expect(NOT_REFS.filter((e) => !found.some((f) => excuses(e, f)))).toEqual([]);
  });
});
