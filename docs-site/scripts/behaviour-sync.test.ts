// What docs-site/README.md promises about the sync: a folder cannot be left out of the sidebar, a
// relative link to a file that does not exist fails, and code is left as written.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BASE, GROUPS } from './site.ts';
import { type LinkContext, plan, rewriteLinks, sync } from './sync.ts';

let parent = '';
afterEach(() => {
  if (parent) rmSync(parent, { recursive: true, force: true });
});

const put = (root: string, files: Readonly<Record<string, string>>): void => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
};

/** A repository in <tmp>/repo, so that a file can also exist outside it, in <tmp>. */
const repo = (overrides: Readonly<Record<string, string>> = {}): string => {
  parent = mkdtempSync(join(tmpdir(), 'docs-behaviour-'));
  const root = join(parent, 'repo');
  const files: Record<string, string> = { 'CONTRIBUTING.md': '# Contributing\n\nText.\n', 'SECURITY.md': '# Security\n\nText.\n' };
  for (const folder of GROUPS.flatMap((g) => g.folders)) files[`${folder}/README.md`] = `# ${folder}\n\nA folder.\n`;
  files['docs-site/pages/index.md'] = '# Home\n\nText.\n';
  files['docs-site/pages/start-here.md'] = '# Start here\n\nText.\n';
  put(root, { ...files, ...overrides });
  return root;
};

describe('the page plan', () => {
  it('fails when an app with a README has no sidebar group, as for a library', () => {
    const root = repo({ 'apps/new-app/README.md': '# New app\n\nText.\n' });
    expect(() => plan(root)).toThrow(/no sidebar group in docs-site\/scripts\/site.ts for: apps\/new-app/);
  });
});

describe('links that cannot work on GitHub fail the sync', () => {
  it('refuses a link that leaves the repository, even when the file exists on this machine', () => {
    const root = repo({ 'gateway/README.md': '# gateway\n\nSee [notes](../../notes.md) and [up](../..).\n' });
    writeFileSync(join(parent, 'notes.md'), 'outside the repository');
    expect(() => sync(root, join(parent, 'out'))).toThrow(/2 broken relative links:\n {2}gateway\/README.md: \.\.\/\.\.\/notes\.md\n {2}gateway\/README.md: \.\.\/\.\./);
  });

  it('refuses a path from the site root, even when the same path exists beside the README', () => {
    const root = repo({ 'gateway/README.md': '# gateway\n\nSee [caps](/src/caps.ts).\n', 'gateway/src/caps.ts': '' });
    expect(() => sync(root, join(parent, 'out'))).toThrow(/1 broken relative link:\n {2}gateway\/README.md: \/src\/caps\.ts/);
  });
});

describe('links inside code are left as written', () => {
  const ctx: LinkContext = { pages: new Map([['evals/README.md', 'evals']]), kind: (path) => (path === 'evals' ? 'dir' : undefined) };

  it.each([
    ['a longer fence that holds a shorter one', ['````md', '```ts', '[x](missing.md)', '```', '[y](missing.md)', '````']],
    ['a tilde fence that holds a backtick fence', ['~~~', '```', '[x](missing.md)', '```', '~~~']],
    ['a fence indented under a list item', ['- An example:', '', '  ```md', '  [x](missing.md)', '  ```']],
    ['a double-backtick span that holds a single backtick', ['Write ``a ` [x](missing.md)`` as is.']],
  ])('%s', (_, lines) => {
    const markdown = [...lines, '', 'Then [evals](../evals/).'].join('\n');
    expect(rewriteLinks(markdown, 'gateway/README.md', ctx)).toEqual({ text: markdown.replace('(../evals/)', `(${BASE}/evals/)`), broken: [] });
  });
});
