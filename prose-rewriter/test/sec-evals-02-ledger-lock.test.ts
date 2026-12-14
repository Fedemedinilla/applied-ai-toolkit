// sec-evals-02 (audit of 2026-12-13, OWASP LLM06): the spend ledger's lock must keep two runs from
// both passing the monthly cap. withLock() takes over any lock older than LOCK_STALE_MS by mtime
// alone, and removes the lock in `finally` without checking it is still its own, so a run that is
// alive but paused inside its critical section loses the lock to a second run, and then writes
// over that run's reservation. Fake ledger in a temp dir; no gateway, no model.
import { mkdtempSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCK_STALE_MS, openLedger, type Clock } from '../evals/spend.ts';

const AT = new Date('2026-12-13T15:00:00.000Z');

describe('sec-evals-02: the ledger lock holds while its run is alive', () => {
  it('a second run cannot reserve, nor have its reservation overwritten, while the first holds the lock', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sec-evals-ledger-')), 'eval-spend.json');
    const lock = `${path}.lock`;
    const steady: Clock = { now: () => AT };
    const runB = openLedger({ path, monthlyCapUsd: 2, clock: steady });
    let bGranted = false;
    let hooked = false;
    // Run A's clock is read inside its critical section (after read(), before write()). There the
    // test plays out what happens while A is paused (SIGSTOP, laptop sleep, a slow disk) for longer
    // than LOCK_STALE_MS: A's lock ages, and run B asks for its own reservation.
    const pausedA: Clock = {
      now: () => {
        if (!hooked) {
          hooked = true;
          const old = (Date.now() - 2 * LOCK_STALE_MS) / 1000; // withLock ages the lock by the real clock
          utimesSync(lock, old, old);
          try {
            runB.reserve(1.5);
            bGranted = true;
          } catch {
            bGranted = false;
          }
        }
        return AT;
      },
    };
    const runA = openLedger({ path, monthlyCapUsd: 2, clock: pausedA });
    runA.reserve(1.5);

    const granted = 1.5 + (bGranted ? 1.5 : 0);
    // Both runs now hold a reservation they will spend: together they must stay within the US$2 cap...
    expect.soft(granted).toBeLessThanOrEqual(2);
    // ...and the ledger must count every reservation it granted.
    expect.soft(runB.month().openUsd).toBe(granted);
  }, 20_000);
});
