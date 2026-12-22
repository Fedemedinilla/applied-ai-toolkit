// An empty result of sql/audit.sql means that every object in public follows rules 1 to 5 of
// 0001_conventions.sql (README, step 7). Each case opens one gap on an otherwise closed object and
// expects exactly that violation, so no branch of the query can be covered by another one.
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUDIT_SQL, openDb } from './helpers/db.ts';

let db: PGlite;

beforeAll(async () => {
  db = await openDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});

const CLOSED_TABLE = `
  create table public.notes (id uuid primary key, body text);
  alter table public.notes enable row level security;
  comment on table public.notes is 'Scratch table.';
  revoke all on table public.notes from public, anon, authenticated, service_role;
`;

const closedFunction = (name: string, setting = "set search_path = ''") => `
  create function public.${name}() returns int language sql ${setting} as 'select 1';
  revoke execute on function public.${name}() from public, anon, authenticated, service_role;
`;

/** The audit after `sql`, inside a transaction that is rolled back. */
async function auditAfter(sql: string): Promise<[string, string][]> {
  await db.exec('begin');
  try {
    await db.exec(sql);
    const rows = (await db.query<{ violation: string; object: string }>(AUDIT_SQL)).rows;
    return rows.map((r) => [r.violation, r.object]);
  } finally {
    await db.exec('rollback');
  }
}

describe('sql/audit.sql, one gap at a time', () => {
  it('reports nothing for a closed table and a closed function', async () => {
    expect(await auditAfter(CLOSED_TABLE + closedFunction('helper'))).toEqual([]);
  });

  it.each([
    ['anon reads one column', 'grant select (body) on public.notes to anon', 'anon has a privilege'],
    ['anon may only delete', 'grant delete on public.notes to anon', 'anon has a privilege'],
    ['authenticated updates one column', 'grant update (body) on public.notes to authenticated', 'authenticated can write'],
    ['authenticated may only delete', 'grant delete on public.notes to authenticated', 'authenticated can write'],
    ['service_role may truncate', 'grant truncate on public.notes to service_role', 'service_role has TRUNCATE, REFERENCES, TRIGGER or MAINTAIN'],
  ])('reports a table where %s', async (_, grant, violation) => {
    expect(await auditAfter(`${CLOSED_TABLE} ${grant};`)).toEqual([[violation, 'notes']]);
  });

  it.each(['anon', 'authenticated'])('reports a function that only %s may execute', async (role) => {
    const sql = `${closedFunction('helper')} grant execute on function public.helper() to ${role};`;
    expect(await auditAfter(sql)).toEqual([['anon or authenticated can execute', 'helper()']]);
  });

  it('reports a partitioned table without row level security', async () => {
    const sql = `
      create table public.events (id uuid) partition by hash (id);
      comment on table public.events is 'Scratch table.';
      revoke all on table public.events from public, anon, authenticated, service_role;
    `;
    expect(await auditAfter(sql)).toEqual([['table without row level security', 'events']]);
  });

  it('reports a function whose search_path is set to something else than empty', async () => {
    expect(await auditAfter(closedFunction('helper', 'set search_path = public'))).toEqual([
      ['function without an empty search_path', 'helper()'],
    ]);
  });

  it('reports a procedure without a search_path', async () => {
    const sql = `
      create procedure public.sweep() language sql as 'select 1';
      revoke execute on procedure public.sweep() from public, anon, authenticated, service_role;
    `;
    expect(await auditAfter(sql)).toEqual([['function without an empty search_path', 'sweep()']]);
  });

  it('reports a view that sets security_invoker to false', async () => {
    const sql = `
      create view public.account_list with (security_invoker = false) as select user_id, role from public.accounts;
      revoke all on public.account_list from public, anon, authenticated, service_role;
      grant select on public.account_list to authenticated;
    `;
    expect(await auditAfter(sql)).toEqual([['view readable by authenticated that bypasses RLS', 'account_list']]);
  });
});
