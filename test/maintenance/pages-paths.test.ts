// pages.yml deploys only on a push that changes one of its `paths`. A file the published site is
// built from but the list misses would leave the site stale after a merge, with no failure
// anywhere. These tests follow every relative import of the five published apps and of the guard
// the deploy runs, and take every docs page from the docs site's own plan, and check that the
// list covers each file.
//
// The fences keep test/ from importing apps/ or docs-site/, so the app list and the docs pages are
// read from those files' text: PAGES_APPS from apps/pages.ts, the root documents from
// docs-site/scripts/site.ts, and every README.md and CASE-STUDY.md the site turns into a page.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, matchesGlob, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const workflow = read('.github/workflows/pages.yml');

/** The apps pages.yml publishes, as apps/pages.ts lists them. */
const PAGES_APPS = [...(/export const PAGES_APPS = \[([^\]]*)\] as const;/.exec(read('apps/pages.ts'))?.[1] ?? '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1] ?? '');

/** The files the docs site turns into pages: its own pages, the READMEs and case studies, and the root documents. */
function docsSources(): string[] {
  const folders = [
    ...readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name),
    ...readdirSync(join(ROOT, 'apps'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `apps/${e.name}`),
  ];
  const pages = folders.flatMap((f) => ['README.md', 'CASE-STUDY.md'].map((name) => `${f}/${name}`)).filter((p) => existsSync(join(ROOT, p)));
  const rootDocs = [...read('docs-site/scripts/site.ts').matchAll(/\{ file: '([A-Z]+\.md)'/g)].map((m) => m[1] ?? '');
  return [...pages, ...rootDocs, ...filesUnder(join(ROOT, 'docs-site/pages')).map(repoPath)];
}

/** The push `paths` of pages.yml, in order, quotes removed. */
export function pushPaths(text: string): string[] {
  const block = /^ {4}paths:\n((?: {6}- .+\n)+)/m.exec(text)?.[1];
  if (block === undefined) throw new Error('pages.yml has no push paths');
  return block.trimEnd().split('\n').map((line) => line.replace(/^ {6}- /, '').replace(/^'(.*)'$/, '$1'));
}

/** GitHub's rule for `paths`: the last pattern that matches decides, and a `!` pattern excludes. */
export function triggers(patterns: readonly string[], file: string): boolean {
  let hit = false;
  for (const pattern of patterns) {
    const negated = pattern.startsWith('!');
    if (matchesGlob(file, negated ? pattern.slice(1) : pattern)) hit = !negated;
  }
  return hit;
}

const SOURCE = /\.(ts|tsx|js|mjs|css|html)$/;
// ES imports, new URL(..., import.meta.url), CSS @import and HTML src= and href=. Only relative
// paths: a file read through join() or resolve() in a Vite config is not followed.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new URL\(\s*|@import\s+(?:url\(\s*)?|\b(?:src|href)=)['"](\.{1,2}\/[^'"?#]*)/g;
const isTest = (path: string) => path.split('/').includes('test') || path.endsWith('.test.ts');
const repoPath = (abs: string) => relative(ROOT, abs).split(sep).join(posix.sep);

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const abs = join(dir, e.name);
    // A dotfile is left out: node's matchesGlob never matches one with **, where GitHub's does.
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) return [];
    return e.isDirectory() ? filesUnder(abs) : [abs];
  });
}

/** Every file reachable by relative references from `entries`, tests left out. */
function closure(entries: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const abs = queue.pop() as string;
    const path = repoPath(abs);
    if (seen.has(path) || isTest(path)) continue;
    seen.add(path);
    if (!SOURCE.test(abs)) continue;
    for (const [, spec] of readFileSync(abs, 'utf8').matchAll(SPECIFIER)) {
      const target = resolve(abs, '..', spec ?? '');
      if (existsSync(target) && statSync(target).isFile()) queue.push(target);
    }
  }
  return seen;
}

describe('the push paths of pages.yml', () => {
  const patterns = pushPaths(workflow);

  it('follow GitHub’s order: the last match decides', () => {
    expect(triggers(['apps/**', '!**/test/**'], 'apps/caja/test/a.ts')).toBe(false);
    expect(triggers(['!**/test/**', '**/README.md'], 'test/README.md')).toBe(true);
    expect(triggers(['apps/**'], 'wp-hardening/plugin.php')).toBe(false);
  });

  it('read the five published apps and the two root documents from their sources', () => {
    expect(PAGES_APPS).toEqual(['caja', 'receipt', 'replay-lab', 'checklist', 'rewriter']);
    expect(docsSources()).toEqual(expect.arrayContaining(['CONTRIBUTING.md', 'SECURITY.md', 'gateway/README.md', 'docs-site/pages/index.md']));
  });

  it('cover every file the published apps and the deploy guard import, outside their tests', () => {
    const entries = [
      ...PAGES_APPS.flatMap((app) => filesUnder(join(ROOT, 'apps', app))),
      join(ROOT, 'apps/pages.ts'),
      join(ROOT, 'csp-build-guard/cli.ts'),
    ];
    const files = closure(entries);
    // Not vacuous: the walk leaves apps/ and reaches the libraries.
    expect([...files].filter((f) => f.startsWith('prose-rewriter/src/')).length).toBeGreaterThan(0);
    expect([...files].filter((f) => f.startsWith('slop-lint/src/')).length).toBeGreaterThan(0);
    expect([...files].filter((f) => !triggers(patterns, f))).toEqual([]);
  });

  it('cover every page of the docs site and the site itself', () => {
    const sources = docsSources();
    expect(sources.length).toBeGreaterThan(20);
    expect(sources.filter((f) => !triggers(patterns, f))).toEqual([]);
    expect(triggers(patterns, 'docs-site/scripts/sync.ts')).toBe(true);
  });

  it('leave out what is not published, so the filter saves runs', () => {
    for (const file of ['wp-hardening/src/Plugin.php', 'gateway/sql/schema.sql', 'gateway/test/caps.test.ts', 'apps/caja/test/app.test.ts', '.github/workflows/ci.yml', 'prose-rewriter/evals/cli.ts']) {
      expect(triggers(patterns, file), file).toBe(false);
    }
  });
});
