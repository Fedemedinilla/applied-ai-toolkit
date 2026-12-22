/** The human-readable report, and the JSON text that --json and --sarif print. */
import type { PageWeight } from './checks/js-budget.ts';
import type { GuardReport } from './types.ts';

/**
 * Text from the build, for one line of a terminal or a CI log. A line break or another control
 * character is written as \uXXXX, so the text cannot start a line of its own: GitHub Actions runs a
 * line that starts with "::" as a command. It also reads "##[" as one, anywhere in a line.
 */
export const printable = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]|#(?=#\[)/g, escapeChar);

const escapeChar = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

/** Indented JSON with "##[" broken up for the same reason. \uXXXX is a JSON escape, so it parses to the same value. */
export const printableJson = (value: unknown): string => JSON.stringify(value, null, 2).replace(/#(?=#\[)/g, escapeChar);

const HEAVIEST = 5;
const LABEL = { pass: 'PASS', fail: 'FAIL', skip: 'SKIP' } as const;
const kb = (bytes: number) => (bytes / 1000).toFixed(1).padStart(6);

export function formatReport(report: GuardReport, displayDir: string): string {
  const lines = [`csp-build-guard: ${displayDir} (${report.pages} HTML page${report.pages === 1 ? '' : 's'})`];
  const width = Math.max(...report.checks.map((c) => c.id.length));
  for (const check of report.checks) {
    lines.push(`${LABEL[check.status]} ${check.id.padEnd(width)}  ${printable(check.summary)}`);
    for (const failure of check.failures) lines.push(`     - ${printable(failure.message)}`);
    if (check.id === 'js-budget' && Array.isArray(check.details)) {
      // The heaviest pages only; --json has every page with its files.
      const weights = [...(check.details as PageWeight[])].sort((x, y) => y.total.gzip - x.total.gzip);
      for (const w of weights.slice(0, HEAVIEST)) {
        const limits = [w.gzipKb === undefined ? '' : `gzip <= ${w.gzipKb}`, w.brotliKb === undefined ? '' : `brotli <= ${w.brotliKb}`].filter(Boolean).join(', ');
        lines.push(`       ${kb(w.total.gzip)} kB gzip ${kb(w.total.brotli)} kB brotli  ${printable(w.page)}  (${limits} kB)`);
      }
      if (weights.length > HEAVIEST) lines.push(`       ... ${weights.length - HEAVIEST} lighter pages in --json`);
    }
  }
  const failed = report.checks.filter((c) => c.status === 'fail').length;
  const ran = report.checks.filter((c) => c.status !== 'skip').length;
  lines.push(failed ? `FAILED: ${failed} of ${ran} checks` : `OK: ${ran} checks passed, ${report.checks.length - ran} skipped`);
  return `${lines.join('\n')}\n`;
}
