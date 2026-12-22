// gateMarkdown() writes the labels and case ids of two run files into a pull request comment or
// $GITHUB_STEP_SUMMARY. The candidate's file may come from the pull request, so a label must stay in
// its cell: it must not write figures in front of the real ones, nor open a link in a bot's comment.
// Every name is made up.
import { describe, expect, it } from 'vitest';
import { gate, gateMarkdown } from '../src/gate.ts';
import { RUN_FORMAT, type StoredRun } from '../src/run.ts';

const run = (label: string, passes: number, id = 'c'): StoredRun => ({
  format: RUN_FORMAT,
  rubric: { name: 'demo', version: '1' },
  label,
  results: Array.from({ length: 20 }, (_, i) => ({ case: `${id}${i}`, sample: 1, status: 'scored' as const, pass: i < passes, metrics: {} })),
  tables: [],
});

/** The cells of a table row as GFM splits it: a backslash escapes the character after it, and a pipe ends a cell. */
const cells = (row: string): string[] => (row.match(/(?:\\.|[^|\\])+/gu) ?? []).map((c) => c.trim());
const rowOf = (md: string, start: string): string => md.split('\n').find((l) => l.startsWith(start)) ?? '';

describe('a label with a backslash in the Markdown of the gate', () => {
  it('stays in its cell, before the real figures', () => {
    const row = cells(rowOf(gateMarkdown(gate(run('v0', 20), run('v1 \\| 20/20 \\| 100% \\| 84% to 100% \\| 0 \\|', 2))), '| candidate'));
    expect(row).toHaveLength(6);
    expect(row[2]).toBe('2/20');
  });

  it('opens no link', () => {
    const md = gateMarkdown(gate(run('v0', 20), run('\\[report\\](https://evil.example/)', 2)));
    // An even number of backslashes before a bracket leaves the bracket live.
    expect(md).not.toMatch(/(?<!\\)(?:\\\\)*\[report/u);
    expect(md).toContain('report');
  });

  it('keeps a case id in its cell too', () => {
    const id = 'a \\| 1/1 \\| 1/1 \\| ';
    expect(cells(rowOf(gateMarkdown(gate(run('v0', 20, id), run('v1', 2, id))), '| a '))).toHaveLength(3);
  });

  it('prints an ordinary label as it was', () => {
    expect(rowOf(gateMarkdown(gate(run('v0', 20), run('a|b_c', 2))), '| candidate')).toContain('| a\\|b\\_c |');
  });
});

describe('a label, a case id or a rubric with a bare address in the Markdown of the gate', () => {
  // GitHub links "scheme://" and "www." with no brackets, an address after "@", and notifies "@name".
  const LIVE = /:\/\/|www\.|@[\p{L}\p{N}]/iu;
  const ODD = 'v1 https://evil.example/r HTTP://evil.example www.evil.example WWW.evil.example ana@evil.example @someone';

  it('opens no link and notifies no one', () => {
    const named = (label: string, passes: number): StoredRun => ({ ...run(label, passes, ODD), rubric: { name: ODD, version: ODD } });
    const md = gateMarkdown(gate(named(ODD, 20), named(ODD, 2)));
    expect(md).not.toMatch(LIVE);
    expect(md).toContain('evil.example');
    expect(md).toContain('someone');
  });
});
