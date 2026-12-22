import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseConfig } from '../src/config.ts';
import { runGuard } from '../src/run.ts';
import type { CheckId, GuardReport } from '../src/types.ts';

/** Writes a small build into a fresh temporary folder and runs the guard over it. */
export function guard(files: Record<string, string>, config: unknown, env: Record<string, string> = {}): GuardReport {
  const dir = mkdtempSync(join(tmpdir(), 'csp-guard-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return runGuard({ dir, config: parseConfig(config, dir), env });
}

export const messages = (report: GuardReport, id: CheckId): string[] => report.checks.find((c) => c.id === id)?.failures.map((f) => f.message) ?? [];

/** CPU milliseconds of a call, so other processes on the machine do not count. */
export function cpuMs(run: () => unknown): number {
  const start = process.cpuUsage();
  run();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
}
