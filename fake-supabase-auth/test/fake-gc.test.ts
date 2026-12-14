/**
 * A hung or delayed call has to abort at its signal even when a garbage collection runs while it
 * waits. Undici links a Request's signal to its parent's only while the Request object is alive,
 * so the fake holds the caller's Request and its own until the call settles, as Node's fetch
 * does. Without that, fake-auth.test.ts "honors the signal of a Request passed with no init" hung
 * until the 30 s test timeout whenever a collection fell inside its 50 ms (CI run 49403210225).
 */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeSupabase, type FakeSupabase } from '../src/fake-auth.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

/** Settles with the error's name, or with 'still pending' if the call outlives the deadline. */
async function outcome(call: Promise<Response>, deadlineMs: number): Promise<string> {
  const settled = call.then(
    () => 'resolved',
    (error: unknown) => (error instanceof Error ? error.name : String(error)),
  );
  // Collections while the call waits, the way a busy test run triggers them.
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    gc();
  }
  return Promise.race([settled, new Promise<string>((resolve) => setTimeout(() => resolve('still pending'), deadlineMs))]);
}

let fake: FakeSupabase;

beforeEach(async () => {
  fake = await createFakeSupabase();
});

describe('a garbage collection while a call waits', () => {
  it('still aborts a hung call at the signal of a Request passed with no init', async () => {
    fake.knobs.hang = true;
    for (let run = 0; run < 5; run++) {
      const call = fake.fetch(new Request(`${fake.url}/auth/v1/user`, { signal: AbortSignal.timeout(50) }));
      expect(await outcome(call, 1000)).toBe('TimeoutError');
    }
  });

  it('still aborts a delayed call at the signal of a Request passed with no init', async () => {
    fake.knobs.delays['/auth/v1/user'] = 10_000;
    for (let run = 0; run < 5; run++) {
      const call = fake.fetch(new Request(`${fake.url}/auth/v1/user`, { signal: AbortSignal.timeout(50) }));
      expect(await outcome(call, 1000)).toBe('TimeoutError');
    }
  });

  it('still aborts a hung call at a timeout passed in init', async () => {
    fake.knobs.hang = true;
    for (let run = 0; run < 5; run++) {
      const call = fake.fetch(`${fake.url}/auth/v1/user`, { signal: AbortSignal.timeout(50) });
      expect(await outcome(call, 1000)).toBe('TimeoutError');
    }
  });
});
