// `npm run lint:docs` and the CI step that runs the ./slop-lint action over the docs must lint the
// same files as the same genre. Otherwise a doc can pass one and fail the other, or a genre change
// in package.json leaves the code-scanning results on the old one.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The genre and the file arguments of the lint:docs script. */
function script(): { genre: string | undefined; files: string[] } {
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>;
  const args = (scripts['lint:docs'] ?? '').split(/\s+/).filter(Boolean);
  const at = args.indexOf('--genre');
  return { genre: at >= 0 ? args[at + 1] : undefined, files: args.filter((a) => a.endsWith('.md')) };
}

/** The genre and the files of the CI step with `id: slop`, read as text: the repository has no YAML parser. */
function ciStep(): { genre: string | undefined; files: string[] } {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const start = ci.indexOf('      - id: slop\n');
  expect(start).toBeGreaterThan(-1);
  const end = ci.indexOf('\n      - ', start + 1);
  const step = ci.slice(start, end < 0 ? undefined : end);
  const files = /\n {10}files: >-\n((?: {12}.*\n)+)/.exec(step)?.[1] ?? '';
  return { genre: /\n {10}genre: (\S+)\n/.exec(step)?.[1], files: files.split(/\s+/).filter(Boolean) };
}

describe('lint:docs and the CI slop step', () => {
  it('lint the docs as the doc genre', () => {
    expect(script().genre).toBe('doc');
    expect(ciStep().genre).toBe('doc');
  });

  it('lint the same files', () => {
    const files = script().files;
    expect(files.length).toBeGreaterThan(10);
    expect([...new Set(ciStep().files)].sort()).toEqual([...new Set(files)].sort());
  });
});
