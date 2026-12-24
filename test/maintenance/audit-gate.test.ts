// The npm audit gate with documented exceptions (MAINTENANCE.md, Dependencies). The gate keeps
// its level: any advisory against a runtime dependency fails it, unless an exception names that
// advisory, says why it does not reach this code, and has not expired.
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
