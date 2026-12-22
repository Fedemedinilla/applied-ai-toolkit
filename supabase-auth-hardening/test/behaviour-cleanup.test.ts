// Each reservation of a code attempt deletes the rows older than the window, so otp_attempts stays
// bounded by active addresses (README, "Cleanup happens in the reservation"). An address nobody asks
// about again must not keep its rows.
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { address, allow, asRole, FRESH_DB_TIMEOUT, openDb, scalar } from './helpers/db.ts';

it("a reservation removes another address's rows that left the window", async () => {
  const db = await openDb();
  try {
    const gone = address('gone');
    const active = address('active');
    await allow(db, gone, active);
    const reserve = (email: string) =>
      asRole(db, 'service_role', () => scalar<string>(db, 'select public.reserve_otp_attempt($1)::text', [email]));
    await reserve(gone);
    await db.exec("update public.otp_attempts set created_at = now() - interval '25 hours'");

    expect(await reserve(active)).toBe('recorded');

    const rows = await db.query<{ hash: Uint8Array }>('select email_hash as hash from public.otp_attempts');
    expect(rows.rows.map((r) => Buffer.from(r.hash).toString('hex'))).toEqual([createHash('sha256').update(active).digest('hex')]);
  } finally {
    await db.close();
  }
}, FRESH_DB_TIMEOUT);
