// The npm audit gate of the Quality workflow, with documented exceptions (MAINTENANCE.md,
// Dependencies). It runs `npm audit --omit=dev --audit-level=low --json` in a folder, so any
// advisory against a runtime dependency counts, at any severity. An advisory passes only when
// `<folder>/audit-exceptions.json` names it with a reason, the evidence that it does not reach
// this code, and an expiry date at most 90 days ahead. An expired exception, or one that matches
// no advisory, fails the gate too. With no exceptions file it is the plain npm audit gate.
//
// Usage: node test/maintenance/audit-gate.ts <folder>
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface AuditException {
  /** The advisory's URL, as `npm audit --json` gives it in `via[].url`. */
  readonly advisory: string;
  readonly package: string;
  /** Why the advisory does not reach this code. */
  readonly reason: string;
  /** How that was checked, so the next person can check it again. */
  readonly evidence: string;
  /** YYYY-MM-DD, the last day the exception holds. */
  readonly expires: string;
}

interface Via {
  readonly url?: string;
}

/** The part of `npm audit --json` (format 2) the gate reads. */
export interface AuditReport {
  readonly vulnerabilities: Readonly<Record<string, { readonly name: string; readonly severity: string; readonly via: readonly (string | Via)[] }>>;
}

export interface GateResult {
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly excepted: readonly string[];
}

const MAX_DAYS = 90;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const days = (from: string, to: string): number => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/** `today` is YYYY-MM-DD. A package listed only through another package's advisory needs no entry. */
export function gate(report: AuditReport, exceptions: readonly AuditException[], today: string): GateResult {
  const problems: string[] = [];
  const excepted: string[] = [];
  const used = new Set<AuditException>();
  for (const e of exceptions) {
    if (e.reason.trim() === '' || e.evidence.trim() === '' || !DATE.test(e.expires) || Number.isNaN(Date.parse(e.expires))) {
      problems.push(`the exception for ${e.package}: ${e.advisory} needs a reason, evidence and an expiry date (YYYY-MM-DD)`);
    } else if (days(today, e.expires) > MAX_DAYS) {
      problems.push(`the exception for ${e.package}: ${e.advisory} expires on ${e.expires}, more than ${MAX_DAYS} days after ${today}`);
    }
  }
  for (const [name, v] of Object.entries(report.vulnerabilities)) {
    // npm audit's own gate fails on any listed package, so each one must be explained: by an
    // advisory of its own, or by a vulnerable package the report also lists.
    if (v.via.length === 0) problems.push(`${name}: listed as vulnerable with nothing that explains it`);
    for (const via of v.via) {
      if (typeof via === 'string') {
        if (report.vulnerabilities[via] === undefined) problems.push(`${name}: listed as vulnerable through ${via}, which the report does not list`);
        continue;
      }
      if (via.url === undefined) {
        problems.push(`${name}: an advisory with no url`);
        continue;
      }
      const e = exceptions.find((x) => x.package === name && x.advisory === via.url);
      if (e === undefined) {
        problems.push(`${name}: ${via.url} has no exception`);
        continue;
      }
      used.add(e);
      if (days(today, e.expires) < 0) problems.push(`${name}: ${via.url} has an exception that expired on ${e.expires}`);
      else excepted.push(`${name}: ${via.url} (expires ${e.expires})`);
    }
  }
  for (const e of exceptions) if (!used.has(e)) problems.push(`the exception for ${e.package}: ${e.advisory} matches no advisory: remove it`);
  return { ok: problems.length === 0, problems, excepted };
}

function main(folder: string): number {
  const dir = resolve(folder);
  const audit = spawnSync('npm', ['audit', '--omit=dev', '--audit-level=low', '--json'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (audit.error !== undefined) throw audit.error;
  // npm audit exits 1 when it finds anything; the JSON says what. Any other failure has no report.
  const report = JSON.parse(audit.stdout) as AuditReport & { error?: unknown };
  if (report.error !== undefined || report.vulnerabilities === undefined) {
    console.error(`audit-gate: npm audit gave no report in ${dir}:\n${audit.stdout}${audit.stderr}`);
    return 2;
  }
  const file = join(dir, 'audit-exceptions.json');
  const exceptions = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { exceptions: AuditException[] }).exceptions : [];
  const result = gate(report, exceptions, new Date().toISOString().slice(0, 10));
  for (const line of result.excepted) console.log(`excepted: ${line}`);
  for (const line of result.problems) console.error(`FAIL ${line}`);
  console.log(`audit-gate: ${folder}: ${result.ok ? 'pass' : 'fail'} (${result.excepted.length} excepted, ${result.problems.length} problem(s))`);
  return result.ok ? 0 : 1;
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (folder === undefined) {
    console.error('usage: node test/maintenance/audit-gate.ts <folder>');
    process.exit(3);
  }
  process.exit(main(folder));
}
