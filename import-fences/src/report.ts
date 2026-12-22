import type { CheckResult } from './check.ts';

/**
 * Control characters, line separators and direction marks as `\uXXXX`, and the bracket of `##[` too. A specifier or a file name
 * may hold them, and printed as they are they could fake a line of the report, a workflow command in a job log or a terminal
 * escape code.
 */
const visible = (text: string) => text.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]|(?<=##)\[/gu, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** One line per violation, `file:line:column  rule  reason`, then a summary line. */
export function formatText(result: CheckResult): string {
  const lines = result.violations.map((v) => {
    const place = v.line > 0 ? `${v.file}:${v.line}:${v.column}` : v.file;
    // A line that starts with :: is a workflow command, spaces before it or not. `./` names the same file.
    return `${visible(place).replace(/^(?=\s*::)/, './')}  ${v.rule}  ${visible(v.reason)}${v.why === undefined ? '' : `. Why: ${v.why}`}`;
  });
  const count = result.violations.length;
  lines.push(`import-fences: ${count} violation${count === 1 ? '' : 's'} in ${result.files} files, ${result.rules} rules`);
  return `${lines.join('\n')}\n`;
}
