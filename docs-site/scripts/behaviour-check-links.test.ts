// What docs-site/README.md promises about the checks of the build: a broken link stops it. The CI
// job sees only the exit code of the two scripts, so both are run as commands over a temporary tree.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { brokenLinks } from './check-links.ts';
import { BASE, GROUPS } from './site.ts';
import { plan } from './sync.ts';

let root = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const put = (files: Readonly<Record<string, string>>): void => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
};

const empty = (): string => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'docs-cli-')));
  return root;
};

describe('brokenLinks', () => {
  it('reports a src that points at nothing', () => {
    empty();
    put({ 'index.html': `<script src="${BASE}/_astro/gone.js"></script><img src="${BASE}/gone.svg">` });
    expect(brokenLinks(root)).toEqual([
      `index.html: ${BASE}/_astro/gone.js (no such file in the build)`,
      `index.html: ${BASE}/gone.svg (no such file in the build)`,
    ]);
  });

  it('reports an anchor on the same page that has no id', () => {
    empty();
    put({ 'index.html': '<a href="#nope">x</a><h2 id="install">Install</h2>' });
    expect(brokenLinks(root)).toEqual(['index.html: #nope (no element with id "nope" in index.html)']);
  });

  it('reports a link to a folder that holds no page', () => {
    empty();
    put({ 'index.html': `<a href="${BASE}/_astro">x</a>`, '_astro/a.css': '' });
    expect(brokenLinks(root)).toEqual([`index.html: ${BASE}/_astro (no such file in the build)`]);
  });
});

describe('the commands', () => {
  /** A small repository with its own copy of the scripts, which find their root from where they are. */
  const repo = (gatewayReadme = '# gateway\n\nA folder.\n'): void => {
    empty();
    const files: Record<string, string> = {
      'package.json': '{ "type": "module" }',
      'CONTRIBUTING.md': '# Contributing\n\nText.\n',
      'SECURITY.md': '# Security\n\nText.\n',
      'docs-site/pages/index.md': '# Home\n\nText.\n',
      'docs-site/pages/start-here.md': '# Start here\n\nText.\n',
    };
    for (const folder of GROUPS.flatMap((g) => g.folders)) files[`${folder}/README.md`] = `# ${folder}\n\nA folder.\n`;
    put({ ...files, 'gateway/README.md': gatewayReadme });
    mkdirSync(join(root, 'docs-site/scripts'), { recursive: true });
    for (const script of ['site.ts', 'sync.ts', 'check-links.ts']) {
      copyFileSync(fileURLToPath(new URL(script, import.meta.url)), join(root, 'docs-site/scripts', script));
    }
  };

  /** The built site: an empty page for every planned slug and the 404 page. */
  const build = (overrides: Readonly<Record<string, string>> = {}): void => {
    const pages: Record<string, string> = { 'docs-site/dist/404.html': '' };
    for (const { slug } of plan(root)) pages[join('docs-site/dist', slug, 'index.html')] = '';
    put({ ...pages, ...overrides });
  };

  const run = (script: string) => spawnSync(process.execPath, [join(root, 'docs-site/scripts', script)], { cwd: root, encoding: 'utf8' });

  it('sync.ts exits 0 on a good tree and 1, listing the link, on a broken one', () => {
    repo();
    expect(run('sync.ts').status).toBe(0);
    put({ 'gateway/README.md': '# gateway\n\nSee [gone](GONE.md).\n' });
    const failed = run('sync.ts');
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('gateway/README.md: GONE.md');
  });

  it('check-links.ts exits 0 on a good build', () => {
    repo();
    build();
    expect(run('check-links.ts').status).toBe(0);
  });

  it('check-links.ts exits 1 on a broken anchor', () => {
    repo();
    build({ 'docs-site/dist/index.html': `<a href="${BASE}/gateway/#nope">x</a>` });
    const failed = run('check-links.ts');
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('no element with id "nope"');
  });

  it('check-links.ts exits 1 when a planned page was not built', () => {
    repo();
    build();
    rmSync(join(root, 'docs-site/dist/gateway'), { recursive: true });
    const failed = run('check-links.ts');
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('gateway/index.html: planned but not built');
  });
});
