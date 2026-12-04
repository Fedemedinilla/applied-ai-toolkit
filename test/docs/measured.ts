// Checks the figures of the front page against the runs they come from. Each line of the
// "Measured results" section of README.md that states a figure, a table row or a paragraph, links
// the section of a folder's README or case study where the run is told in full. A figure belongs on
// the front page only if a section that line links states it too, so a run told again with new
// numbers fails the front page until it is updated as well.

/** GitHub's heading anchor: lower case, punctuation dropped, each space a hyphen. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/**
 * The text under a level-2 heading, up to the next level-2 heading, or null when the document has
 * no such heading. Fenced code is not special-cased: the README has no `## ` line inside a fence.
 */
export function sectionByTitle(markdown: string, title: string): string | null {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line === `## ${title}`);
  if (start === -1) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/**
 * The text a heading anchor points to: the heading line and everything under it, up to the next
 * heading of the same level or higher. Null when no heading has that anchor.
 */
export function sectionByAnchor(markdown: string, anchor: string): string | null {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => {
    const m = /^(#{1,6}) (.+)$/.exec(line);
    return m !== null && slug(m[2] ?? '') === anchor;
  });
  if (start === -1) return null;
  const level = /^#+/.exec(lines[start] ?? '')?.[0].length ?? 1;
  const end = lines.findIndex((line, i) => {
    if (i <= start) return false;
    const m = /^(#{1,6}) /.exec(line);
    return m !== null && (m[1]?.length ?? 7) <= level;
  });
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

export interface Link {
  readonly text: string;
  readonly target: string;
}

/** Inline links `[text](target)`, in order. */
export function links(markdown: string): Link[] {
  return [...markdown.matchAll(/\[([^\]]*)\]\(([^)\s]+)\)/g)].map((m) => ({ text: m[1] ?? '', target: m[2] ?? '' }));
}

/**
 * The figures of a piece of text: dates, then numbers with an optional decimal part and an optional
 * percent sign. Link targets are left out, since an anchor such as `#on-147-cases` repeats a figure
 * and would check it against itself.
 */
export function figures(markdown: string): string[] {
  const text = markdown.replace(/\]\([^)]*\)/g, ']');
  return [...text.matchAll(/\d{4}-\d{2}-\d{2}|\d+(?:\.\d+)?%?/g)].map((m) => m[0]);
}

/** The lines of a section that state a figure, headings left out: table rows and paragraphs. */
export function claims(section: string): string[] {
  return section.split('\n').filter((line) => !line.startsWith('#') && figures(line).length > 0);
}

/** The body rows of the first table in a piece of markdown, as raw lines. */
export function tableRows(markdown: string): string[] {
  const rows = markdown.split('\n').filter((line) => line.startsWith('|'));
  return rows.slice(2);
}

export interface Mismatch {
  readonly row: string;
  readonly problem: string;
}

/**
 * Every problem with one row: it links no section of a file in this repository, a linked file or
 * anchor does not exist, or a figure of the row is in none of the sections it links.
 * `read` returns a file's text by its path from the repository root, or null when there is none.
 */
export function checkRow(row: string, read: (path: string) => string | null): Mismatch[] {
  const problems: Mismatch[] = [];
  const sections: string[] = [];
  for (const { target } of links(row)) {
    if (/^[a-z]+:/i.test(target)) continue;
    const [path = '', anchor] = target.split('#');
    if (anchor === undefined || anchor === '') {
      problems.push({ row, problem: `${target} links a file, not the section of a run` });
      continue;
    }
    const text = read(path);
    if (text === null) {
      problems.push({ row, problem: `${path} does not exist` });
      continue;
    }
    const section = sectionByAnchor(text, anchor);
    if (section === null) {
      problems.push({ row, problem: `${path} has no heading with the anchor #${anchor}` });
      continue;
    }
    sections.push(section);
  }
  if (sections.length === 0) {
    if (problems.length === 0) problems.push({ row, problem: 'links no section of a file in this repository' });
    return problems;
  }
  const stated = new Set(sections.flatMap(figures));
  for (const figure of figures(row)) {
    if (!stated.has(figure)) problems.push({ row, problem: `${figure} is in none of the sections it links` });
  }
  return problems;
}
