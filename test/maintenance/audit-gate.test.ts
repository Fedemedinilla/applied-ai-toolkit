// The npm audit gate with documented exceptions (MAINTENANCE.md, Dependencies). The gate keeps
// its level: any advisory against a runtime dependency fails it, unless an exception names that
// advisory, says why it does not reach this code, and has not expired.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type AuditException, type AuditReport, gate } from './audit-gate.ts';

const CSS_WHAT = 'https://github.com/advisories/GHSA-4x64-245j-54h4';
const CSS_WHAT_2 = 'https://github.com/advisories/GHSA-2xp8-p559-r942';

// The shape of `npm audit --json`, cut to what the gate reads: a root advisory and a package that
// is vulnerable only through it.
const report = (urls: readonly string[]): AuditReport => ({
  vulnerabilities: {
    'css-what': { name: 'css-what', severity: 'moderate', via: urls.map((url) => ({ url, title: 'css-what advisory', severity: 'moderate' })) },
    svgo: { name: 'svgo', severity: 'moderate', via: ['css-what'] },
  },
});

const exception = (over: Partial<AuditException> = {}): AuditException => ({
  advisory: CSS_WHAT,
  package: 'css-what',
  reason: 'svgo is never run: no svgoOptimizer in the Astro config',
  evidence: 'the build passes with svgo and css-what removed',
  expires: '2027-02-28',
  ...over,
});

const TODAY = '2026-12-10';

describe('the npm audit gate', () => {
  it('passes a report with no advisory', () => {
    expect(gate({ vulnerabilities: {} }, [], TODAY)).toEqual({ ok: true, problems: [], excepted: [] });
  });

  it('fails any advisory that no exception names, whatever its severity', () => {
    const result = gate(report([CSS_WHAT]), [], TODAY);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([`css-what: ${CSS_WHAT} has no exception`]);
  });

  it('passes an advisory that a current exception names, and lists it as excepted', () => {
    const result = gate(report([CSS_WHAT]), [exception()], TODAY);
    expect(result).toEqual({ ok: true, problems: [], excepted: [`css-what: ${CSS_WHAT} (expires 2027-02-28)`] });
  });

  it('still fails a second advisory on the same package that the exception does not name', () => {
    const result = gate(report([CSS_WHAT, CSS_WHAT_2]), [exception()], TODAY);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([`css-what: ${CSS_WHAT_2} has no exception`]);
  });

  it('fails an exception that has expired, on its last day too after it', () => {
    expect(gate(report([CSS_WHAT]), [exception({ expires: '2027-02-28' })], '2027-02-28').ok).toBe(true);
    const result = gate(report([CSS_WHAT]), [exception({ expires: '2027-02-28' })], '2027-03-01');
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([`css-what: ${CSS_WHAT} has an exception that expired on 2027-02-28`]);
  });

  it('fails an exception that matches nothing, so the list does not outlive the advisory', () => {
    const result = gate({ vulnerabilities: {} }, [exception()], TODAY);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([`the exception for css-what: ${CSS_WHAT} matches no advisory: remove it`]);
  });

  it('refuses an exception without a reason, evidence or a valid expiry date', () => {
    for (const bad of [exception({ reason: ' ' }), exception({ evidence: '' }), exception({ expires: 'soon' })]) {
      const result = gate(report([CSS_WHAT]), [bad], TODAY);
      expect(result.ok).toBe(false);
      expect(result.problems[0]).toMatch(/^the exception for css-what: .* needs a reason, evidence and an expiry date \(YYYY-MM-DD\)$/u);
    }
  });

  it('refuses an exception further than 90 days ahead, so each one is looked at again', () => {
    const result = gate(report([CSS_WHAT]), [exception({ expires: '2027-06-30' })], TODAY);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([`the exception for css-what: ${CSS_WHAT} expires on 2027-06-30, more than 90 days after ${TODAY}`]);
  });
  // Security review of 2026-12-10: the gate must fail wherever npm audit's own gate would.
  it('fails an advisory that comes with no url, which no exception can name', () => {
    const result = gate({ vulnerabilities: { 'left-pad': { name: 'left-pad', severity: 'low', via: [{}] } } }, [], TODAY);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual(['left-pad: an advisory with no url']);
  });

  it('fails a vulnerable package with no advisory of its own and no vulnerable package behind it', () => {
    const empty = gate({ vulnerabilities: { a: { name: 'a', severity: 'moderate', via: [] } } }, [], TODAY);
    expect(empty.ok).toBe(false);
    expect(empty.problems).toEqual(['a: listed as vulnerable with nothing that explains it']);
    const dangling = gate({ vulnerabilities: { a: { name: 'a', severity: 'moderate', via: ['b'] } } }, [], TODAY);
    expect(dangling.ok).toBe(false);
    expect(dangling.problems).toEqual(['a: listed as vulnerable through b, which the report does not list']);
  });
});

// The gate reads names and dates, so it cannot tell when the reason of an exception stops being
// true. This checks two parts of the css-what reason on every run: the path in the lockfile (only
// svgo leads to css-what, only Astro brings svgo), and that nothing in the site turns svgo on.
// It does not read Astro's code. That svgoOptimizer is the only place Astro imports svgo was
// checked by hand, for the version the entries name. Delete this together with those entries.
describe('the css-what exceptions of docs-site', () => {
  // Read as text, like pages-paths.test.ts does: the fences keep test/ from importing docs-site/.
  const site = join(fileURLToPath(new URL('../../', import.meta.url)), 'docs-site');
  const read = (path: string) => readFileSync(join(site, path), 'utf8');
  type Locked = Readonly<Record<string, Readonly<Record<string, string>> | undefined>>;
  const locked = Object.entries((JSON.parse(read('package-lock.json')) as { packages: Record<string, Locked> }).packages);
  /** The locked packages that depend on `name` in any way. */
  const dependents = (name: string) =>
    locked.filter(([, p]) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some((kind) => p[kind]?.[name] !== undefined)).map(([path]) => path);

  it('hold while css-what is reached only through svgo, and svgo only through Astro', () => {
    expect(dependents('css-what')).toEqual(['node_modules/css-select', 'node_modules/svgo']);
    expect(dependents('css-select')).toEqual(['node_modules/svgo']);
    expect(dependents('svgo')).toEqual(['node_modules/astro']);
  });

  it('hold while the site sets no SVG optimizer and imports no .svg as a module', () => {
    const sources = ['*.ts', '*.js', '*.mjs', '*.astro', '*.mdx'];
    const tracked = execFileSync('git', ['ls-files', '-z', ...sources], { cwd: site, encoding: 'utf8' }).split('\0').filter(Boolean);
    expect(tracked).toEqual(expect.arrayContaining(['astro.config.mjs', 'src/content.config.mjs']));
    for (const file of tracked) expect(read(file), file).not.toMatch(/svgo|svgOptimizer|\bimport\b[^\n]*\.svg['"]/i);
  });
});
