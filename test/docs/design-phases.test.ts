// The design behind slop-lint's genres, the rewriter and style-refs is split into phases F0 to F9
// (F5a, F6b and so on), and it lives outside this repository. A reader of a README cannot look a
// phase up, and "this folder is at phase F7" goes stale the day the next phase lands. So the docs a
// reader opens, the files `npm run lint:docs` checks, name no phase: they say what a folder holds
// and when a run happened.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** A design phase: F, one digit and an optional letter, as a word of its own. */
const PHASE = /\bF\d[a-z]?\b/g;

/** The tracked files the lint:docs script names, its globs expanded the way the shell does. */
function lintedDocs(): string[] {
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>;
  const patterns = (scripts['lint:docs'] ?? '').split(/\s+/).filter((arg) => arg.endsWith('.md'));
  const out = execFileSync('git', ['ls-files', '-z', '--', ...patterns.map((p) => `:(glob)${p}`)], { cwd: ROOT, encoding: 'utf8' });
  return out.split('\0').filter(Boolean);
}

describe('design phases in the docs', () => {
  it('finds the phases the design names and nothing else', () => {
    const found = (text: string) => [...text.matchAll(PHASE)].map((m) => m[0]);
    expect(found('at phase F7, from F5a; F6b\'s run')).toEqual(['F7', 'F5a', 'F6b']);
    expect(found('F12, FF1, ref1, F1-score, the F key')).toEqual(['F1']);
  });

  it('reads the lint:docs list, root files and folder READMEs alike', () => {
    const docs = lintedDocs();
    expect(docs).toContain('README.md');
    expect(docs).toContain('prose-rewriter/README.md');
    expect(docs).toContain('style-refs/README.md');
  });

  it('names no phase in a doc a reader opens', () => {
    const hits = lintedDocs().flatMap((file) =>
      readFileSync(join(ROOT, file), 'utf8')
        .split('\n')
        .flatMap((line, i) => [...line.matchAll(PHASE)].map((m) => `${file}:${i + 1} ${m[0]}`)),
    );
    expect(hits).toEqual([]);
  });
});
