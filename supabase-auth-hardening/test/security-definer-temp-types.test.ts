/**
 * CWE-426 Untrusted Search Path. reserve_otp_attempt is security definer and sets search_path to
 * ''. Postgres still looks in the caller's temporary schema first for a type name without a schema.
 * If the function declares a variable as plain `text`, a session that may execute it can create a
 * domain pg_temp.text whose check calls a function of its own, and Postgres runs that function as
 * the owner. The README says the server "can reserve an attempt but cannot read, forge or reset the
 * count".
 */
import { describe, expect, it } from 'vitest';
import { address, allow, asRole, FRESH_DB_TIMEOUT, openDb, scalar } from './helpers/db.ts';

describe('reserve_otp_attempt called from a session with its own temporary types', () => {
  // One database per type: plpgsql resolves the types on the first call of a session, and PGlite has one.
  it.each(['text', 'bytea'])("does not run the caller's code as the owner through a temporary %s, so the count stays at the cap", async (type) => {
    const db = await openDb();
    try {
      const victim = address('victim');
      await allow(db, victim);
      // The 20 attempts are written as the owner, so that the first call is the one under test.
      await db.query("insert into public.otp_attempts (email_hash) select sha256(convert_to($1, 'UTF8')) from generate_series(1, 20)", [victim]);

      // The caller has EXECUTE on the function and TEMP on the database, which PUBLIC has by default.
      await asRole(db, 'service_role', () =>
        db.exec(`
          create function pg_temp.payload(v pg_catalog.${type}) returns boolean language plpgsql as $f$
          begin
            delete from public.otp_attempts;
            return true;
          exception when insufficient_privilege then
            return true;
          end $f$;
          create domain pg_temp.${type} as pg_catalog.${type} check (pg_temp.payload(value));
        `),
      );

      expect(await asRole(db, 'service_role', () => scalar<string>(db, 'select public.reserve_otp_attempt($1)', [victim]))).toBe('exhausted');
      expect(await scalar<number>(db, 'select count(*)::int from public.otp_attempts')).toBe(20);
    } finally {
      await db.close();
    }
  }, FRESH_DB_TIMEOUT);
});
