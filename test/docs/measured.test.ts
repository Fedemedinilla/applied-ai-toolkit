import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkRow, claims, figures, sectionByAnchor, sectionByTitle, slug, tableRows } from './measured.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string): string | null => {
  const file = join(ROOT, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

describe('the helpers', () => {
  it('builds the anchors GitHub gives the headings the front page links', () => {
    expect(slug('Redaccion on 111 cases (2026-12-01)')).toBe('redaccion-on-111-cases-2026-12-01');
    expect(slug('Instructions to a model in the text (2026-12-02)')).toBe('instructions-to-a-model-in-the-text-2026-12-02');
    expect(slug('On 147 cases (D3)')).toBe('on-147-cases-d3');
    expect(slug('Measure before changing anything')).toBe('measure-before-changing-anything');
  });

  it('reads a section up to the next heading of the same level', () => {
    const md = ['# Top', '## A', 'a1', '### A.1', 'a2', '## B', 'b1'].join('\n');
    expect(sectionByAnchor(md, 'a')).toBe(['## A', 'a1', '### A.1', 'a2'].join('\n'));
    expect(sectionByAnchor(md, 'a1')).toBe(['### A.1', 'a2'].join('\n'));
    expect(sectionByAnchor(md, 'c')).toBeNull();
    expect(sectionByTitle(md, 'B')).toBe(['## B', 'b1'].join('\n'));
  });

  it('takes dates whole, keeps decimals and percents, and skips link targets', () => {
    expect(figures('0 against 10, 3% against 47%, US$34.20 on 2026-12-01 ([run](a.md#on-147-cases))')).toEqual([
      '0',
      '10',
      '3%',
      '47%',
      '34.20',
      '2026-12-01',
    ]);
  });

  const files: Record<string, string> = { 'x/README.md': '# x\n## Run (2026-12-01)\n| Hard failures | 10 | 0 |\nCost US$34.20.\n## Other\n99 cases' };
  const fake = (path: string) => files[path] ?? null;

  it('passes a row whose figures are all in the linked section', () => {
    expect(checkRow('| 0 against 10 | US$34.20 | [x, 2026-12-01](x/README.md#run-2026-12-01) |', fake)).toEqual([]);
  });

  it('fails a figure the linked section does not state, even if another section does', () => {
    const problems = checkRow('| 0 against 99 | [x](x/README.md#run-2026-12-01) |', fake).map((p) => p.problem);
    expect(problems).toEqual(['99 is in none of the sections it links']);
  });

  it('picks the lines that state a figure, table rows and paragraphs, and no heading', () => {
    const md = ['## Measured results (2026)', 'Intro with no figure.', '', '| Result | Run |', '|---|---|', '| 3% | [x](x/README.md#run-2026-12-01) |', 'Still open: 5.4 points.'].join('\n');
    expect(claims(md)).toEqual(['| 3% | [x](x/README.md#run-2026-12-01) |', 'Still open: 5.4 points.']);
  });

  it('fails a row with no link to a section, a missing file or a missing anchor', () => {
    expect(checkRow('| 3% | no link |', fake).map((p) => p.problem)).toEqual(['links no section of a file in this repository']);
    expect(checkRow('| 3% | [x](x/README.md) |', fake).map((p) => p.problem)).toEqual(['x/README.md links a file, not the section of a run']);
    expect(checkRow('| 3% | [y](y/README.md#run) |', fake).map((p) => p.problem)).toEqual(['y/README.md does not exist']);
    expect(checkRow('| 3% | [x](x/README.md#nope) |', fake).map((p) => p.problem)).toEqual(['x/README.md has no heading with the anchor #nope']);
  });
});

describe('the front page', () => {
  const readme = read('README.md') ?? '';
  const section = sectionByTitle(readme, 'Measured results');

  it('has a "Measured results" section right after the introduction', () => {
    expect(section).not.toBeNull();
    const headings = readme.split('\n').filter((line) => line.startsWith('## '));
    expect(headings[0]).toBe('## Measured results');
  });

  it('states at least three results in its table', () => {
    expect(tableRows(section ?? '').length).toBeGreaterThanOrEqual(3);
  });

  it('takes every figure it states from a run told in this repository', () => {
    const lines = claims(section ?? '');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.flatMap((line) => checkRow(line, read))).toEqual([]);
  });
});
