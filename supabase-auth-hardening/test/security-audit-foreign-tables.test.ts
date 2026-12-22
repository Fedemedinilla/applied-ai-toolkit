/**
 * sql/audit.sql on a foreign table. Postgres has no row level security for one, so authenticated
 * reads every row of a foreign table it may select from. The audit reports the same exposure on a
 * view and a materialized view, and the README says an empty result means every object in public
 * follows the rules.
 */
import { describe, expect, it } from 'vitest';
import { AUDIT_SQL, FRESH_DB_TIMEOUT, openDb } from './helpers/db.ts';

describe('sql/audit.sql on a foreign table', () => {
  it('reports one that authenticated can read, on the whole table or on one column, and not a closed one', async () => {
    const db = await openDb();
    try {
      await db.exec(`
        create foreign data wrapper remote;
        create server crm foreign data wrapper remote;
        create foreign table public.customers (id uuid, email text) server crm;
        comment on foreign table public.customers is 'Rows of another database.';
        revoke all on public.customers from public, anon, authenticated, service_role;
        grant select on public.customers to service_role;
      `);
      const audit = async () => (await db.query<{ violation: string; object: string }>(AUDIT_SQL)).rows;
      const reported = [{ violation: 'foreign table readable by authenticated, which RLS cannot cover', object: 'customers' }];

      expect(await audit()).toEqual([]);
      await expect(db.exec('alter foreign table public.customers enable row level security')).rejects.toThrow();
      await db.exec('grant select on public.customers to authenticated');
      expect(await audit()).toEqual(reported);
      await db.exec('revoke select on public.customers from authenticated; grant select (email) on public.customers to authenticated');
      expect(await audit()).toEqual(reported);
    } finally {
      await db.close();
    }
  }, FRESH_DB_TIMEOUT);
});
