/**
 * sql/schema.sql on a database set up the way Supabase sets up a project: default privileges grant
 * anon and authenticated every new table and function of public, and the publishable key in the
 * browser resolves to anon. A revoke from PUBLIC does not touch a grant made to a role by name, so
 * without a revoke that names them, whoever opens the application can raise the caps, lower a price
 * or erase the counted spend (OWASP LLM06:2026 Unbounded Consumption, through broken access
 * control). sql/upgrade-test.sh checks the same for sql/upgrade.sql on a real PostgreSQL.
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCHEMA_SQL = readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8');

/** The roles and default grants of a Supabase project, as in idempotent-orders/test/helpers/db.ts. */
const SUPABASE_LIKE_ROLES = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

const TABLES = ['model_prices', 'llm_global_caps', 'llm_task_config', 'llm_account_caps', 'llm_usage'];
const USER = '00000000-0000-4000-8000-000000000001';

let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(SUPABASE_LIKE_ROLES);
  await db.exec(SCHEMA_SQL);
  await db.exec(`
    insert into public.model_prices (model, valid_from, input, output, cache_read, cache_write_5m, cache_write_1h, source)
      values ('claude-sonnet-5-5', '2026-01-01T00:00:00Z', 2, 10, 0.2, 2.5, 4, 'test fixture');
    insert into public.llm_global_caps (per_job_usd, daily_per_user_usd, monthly_usd) values (1, 10, 100);
    insert into public.llm_usage (id, user_id, task, prompt_version, model_requested, model_responded, cost_usd, max_tokens)
      values (gen_random_uuid(), '${USER}', 'triage', 'triage@1', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 9.5, 1000);
  `);
}, 60_000);
afterAll(async () => {
  await db.close();
});

/** The SQLSTATE a statement fails with as `role`, or the rows it touched. Rolled back either way. */
async function attempt(role: string, sql: string): Promise<string> {
  await db.exec(`begin; set local role ${role}`);
  try {
    const r = await db.query(sql);
    return `ran, ${String(r.rows.length)} rows`;
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    await db.exec('rollback');
  }
}

describe.each(['anon', 'authenticated'])('sql/schema.sql on a database whose default privileges open public to %s', (role) => {
  it.each([
    ['raise the global caps', 'update public.llm_global_caps set monthly_usd = 1000000, daily_per_user_usd = 1000000, per_job_usd = 1000000 where id returning id'],
    ['erase the counted spend', 'delete from public.llm_usage where true returning id'],
    [
      'load a cheaper price',
      `insert into public.model_prices (model, valid_from, input, output, cache_read, cache_write_5m, cache_write_1h, source)
       values ('claude-sonnet-5-5', now(), 0.0001, 0.0001, 0.0001, 0.0001, 0.0001, 'x') returning model`,
    ],
    ["read every user's ledger rows", 'select user_id, task, cost_usd from public.llm_usage'],
    [
      'fill the month with a reservation',
      `select * from public.reserve_usage(gen_random_uuid(), null, 'x', null, 'low', 'x', 'x', 2147483647, null, now() - interval '1 day', now() - interval '1 day')`,
    ],
  ])('cannot %s', async (_, sql) => {
    expect(await attempt(role, sql)).toBe('42501');
  });

  it('holds no privilege on the tables and functions', async () => {
    const held: string[] = [];
    for (const table of TABLES) {
      const r = await db.query<{ ok: boolean }>("select has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as ok", [role, `public.${table}`]);
      if (r.rows[0]?.ok === true) held.push(table);
    }
    const f = await db.query<{ n: string }>(
      "select proname::text as n from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege($1, oid, 'EXECUTE') order by 1",
      [role],
    );
    expect([...held, ...f.rows.map((row) => row.n)]).toEqual([]);
  });
});

describe('service_role, the role of the secret key, after sql/schema.sql', () => {
  it.each([
    ['read the ledger', 'select cost_usd from public.llm_usage'],
    [
      'append to the ledger',
      `insert into public.llm_usage (id, user_id, task, prompt_version, model_requested, model_responded, cost_usd, max_tokens)
       values (gen_random_uuid(), '${USER}', 'triage', 'triage@1', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 0.01, 1000) returning id`,
    ],
    [
      'reserve a call',
      `select * from public.reserve_usage(gen_random_uuid(), '${USER}', 'triage', null, 'low', 'triage@1', 'claude-sonnet-5-5', 1000, 100, now() - interval '1 day', now() - interval '1 day')`,
    ],
  ])('can still %s', async (_, sql) => {
    expect(await attempt('service_role', sql)).toBe('ran, 1 rows');
  });
});
