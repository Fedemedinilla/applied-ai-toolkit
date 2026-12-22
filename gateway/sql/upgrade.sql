-- Brings a database created from an older schema.sql up to the current rules, for installs that
-- predate them. schema.sql alone only covers new installs. It is safe to run more than once.
--   1. Adds each *_positive check that is missing, with the definition schema.sql gives it. A
--      zero or negative value already in the table fails the run, naming the check. A check that
--      exists under the same name with another definition, or not validated, also fails it.
--   2. Creates usage_for_caps and reserve_usage as schema.sql defines them. Before 0.2.0 they
--      took no p_list_prices, so the bound left out the list prices of registered models with no
--      price in force, and it valued the estimated input at the input price only, below what a
--      call can settle at when its tokens bill as cache writes. The new functions have another
--      signature, so each EXECUTE grant of an old one moves to the new one and the old one is
--      dropped; the adapter of 0.2.0 fails with 42883 until then. Run it as the owner of the two
--      functions, the role that ran schema.sql.
--   3. Takes from the application role every write on the price and config tables and every
--      write but INSERT on llm_usage, TRIGGER and REFERENCES included, and repeats schema.sql's
--      revoke from PUBLIC. Prices are loaded with the migration or admin role, so the role that
--      makes calls cannot lower the price that values them, and the ledger stays append-only.
--      It grants nothing on the tables: give the reads with the grants at the end of schema.sql.
--   4. Takes from anon and authenticated, where those roles exist, every privilege on the five
--      tables and EXECUTE on the three functions. In a Supabase project default privileges can
--      grant them every new object of public, and the publishable key in the browser resolves to
--      anon. A grant you gave on purpose goes too, such as a SELECT that shows users their own
--      rows under row level security: give it again after the run. service_role, the role of the
--      secret key, keeps its grants. With -v app_role=anon the run fails: whoever opens the
--      application would read the ledger and fill the month. With authenticated it warns and
--      leaves that role what point 3 leaves it, so anyone with an account can do the same.
--   5. Fails if the application role can still write, or anon or authenticated can still do
--      anything, through a grant made by another role or one held by a role it belongs to, also
--      when the grant covers some columns only or the role has to SET ROLE first. A revoke only
--      removes grants made by the role that runs it.
--      It cannot hold back the owner of the tables, which can grant itself the writes again: give
--      the gateway a role of its own, with the grants at the end of schema.sql. If the run refuses
--      the role you have, this statement, run by the owner of the tables, closes them to anon and
--      authenticated meanwhile, on a database of any version. The functions run with the rights
--      of their caller, so without the tables they fail:
--
--   revoke all on table public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps, public.llm_usage from anon, authenticated;
--
-- One transaction: on any error nothing changes. Adding a check scans its table under an
-- ACCESS EXCLUSIVE lock, so the gateway's writes wait until the commit; run it when traffic is
-- low. PostgreSQL 17's MAINTAIN privilege is not checked. From the repository root:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v app_role=app_server -f gateway/sql/upgrade.sql
--
-- gateway/sql/upgrade-test.sh checks it against a database built the old way.

\set ON_ERROR_STOP on
\if :{?app_role}
\else
  \echo 'upgrade.sql: pass the application role with -v app_role=<role>'
  do $$ begin raise exception 'upgrade.sql: app_role is not set'; end $$;
\endif

begin;

do $$
declare
  c record;
  have text;
  want text;
  valid boolean;
begin
  for c in select * from (values
    ('public.model_prices', 'model_prices_input_positive', 'input > 0'),
    ('public.model_prices', 'model_prices_output_positive', 'output > 0'),
    ('public.model_prices', 'model_prices_cache_read_positive', 'cache_read > 0'),
    ('public.model_prices', 'model_prices_cache_write_5m_positive', 'cache_write_5m > 0'),
    ('public.model_prices', 'model_prices_cache_write_1h_positive', 'cache_write_1h > 0'),
    ('public.llm_global_caps', 'llm_global_caps_per_job_positive', 'per_job_usd > 0'),
    ('public.llm_global_caps', 'llm_global_caps_daily_positive', 'daily_per_user_usd > 0'),
    ('public.llm_global_caps', 'llm_global_caps_monthly_positive', 'monthly_usd > 0'),
    ('public.llm_account_caps', 'llm_account_caps_per_job_positive', 'per_job_usd > 0'),
    ('public.llm_account_caps', 'llm_account_caps_daily_positive', 'daily_per_user_usd > 0'),
    ('public.llm_usage', 'llm_usage_max_tokens_positive', 'max_tokens > 0')
  ) as v(tbl, name, expr)
  loop
    select pg_catalog.pg_get_constraintdef(oid), convalidated into have, valid
      from pg_catalog.pg_constraint where conrelid = c.tbl::regclass and conname = c.name;
    if not found then
      execute format('alter table %s add constraint %I check (%s)', c.tbl, c.name, c.expr);
      raise notice 'upgrade.sql: added %', c.name;
    else
      -- The definition Postgres gives this expression, from a throwaway constraint.
      execute format('alter table %s add constraint upgrade_sql_probe check (%s) not valid', c.tbl, c.expr);
      select pg_catalog.regexp_replace(pg_catalog.pg_get_constraintdef(oid), ' NOT VALID$', '') into want
        from pg_catalog.pg_constraint where conrelid = c.tbl::regclass and conname = 'upgrade_sql_probe';
      execute format('alter table %s drop constraint upgrade_sql_probe', c.tbl);
      if have <> want or not valid then
        raise exception 'upgrade.sql: % exists as % (validated: %), schema.sql has %; drop it and run again',
          c.name, have, valid, want;
      end if;
    end if;
  end loop;
end;
$$;

-- usage_for_caps and reserve_usage as schema.sql defines them, character for character:
-- upgrade-test.sh compares pg_get_functiondef, the comments and the grants with a database built
-- from schema.sql. On a database from before 0.2.0 these are new signatures, created next to the
-- old ones; the block after them moves each EXECUTE grant to the new one and drops the old one.
-- On a database that already has them, create or replace keeps their oids and grants.
create or replace function public.usage_for_caps(
  p_day_start timestamptz,
  p_month_start timestamptz,
  p_user_id uuid default null,
  p_job_id uuid default null,
  p_exclude_id uuid default null,
  p_list_prices jsonb default null
)
returns table (
  user_day_usd numeric,
  user_day_unpriced integer,
  user_day_bound_usd numeric,
  month_usd numeric,
  month_unpriced integer,
  month_bound_usd numeric,
  job_usd numeric,
  job_unpriced integer,
  job_bound_usd numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  -- A null window would sum zero and switch the cap off silently.
  if p_day_start is null or p_month_start is null then
    raise exception 'usage_for_caps: p_day_start and p_month_start are required'
      using errcode = 'null_value_not_allowed';
  end if;

  return query
  with in_force as (
    select distinct on (p.model) p.model, p.input, p.output, p.cache_read, p.cache_write_5m, p.cache_write_1h
    from public.model_prices as p
    where p.valid_from <= pg_catalog.now()
    order by p.model, p.valid_from desc
  ),
  -- Every price in force, and the list price of each registered model that has none.
  candidates as (
    select f.input, f.output, f.cache_read, f.cache_write_5m, f.cache_write_1h
    from in_force as f
    union all
    select l.input, l.output, l.cache_read, l.cache_write_5m, l.cache_write_1h
    from pg_catalog.jsonb_to_recordset(coalesce(p_list_prices, '[]'::jsonb))
      as l(model text, input numeric, output numeric, cache_read numeric, cache_write_5m numeric, cache_write_1h numeric)
    where not exists (select 1 from in_force as f where f.model = l.model)
  ),
  highest as (
    select
      max(c.input) as input,
      max(c.output) as output,
      greatest(max(c.cache_read), 0.1 * max(c.input)) as cache_read,
      max(c.cache_write_5m) as cache_write_5m,
      max(c.cache_write_1h) as cache_write_1h
    from candidates as c
    -- With no price in force at all, every column is null and so is every bound.
    where exists (select 1 from in_force)
  ),
  -- Live rows: a reservation that another row closed does not count, so each call counts once.
  live as (
    select u.*
    from public.llm_usage as u
    where (u.created_at >= least(p_day_start, p_month_start) or u.job_id = p_job_id)
      and not exists (select 1 from public.llm_usage as r where r.replaces = u.id)
      and u.id is distinct from p_exclude_id
  ),
  bounds as (
    select
      l.id,
      (
        l.input_tokens * coalesce(f.input, h.input)
        + l.output_tokens * coalesce(f.output, h.output)
        + l.cache_read_tokens * coalesce(f.cache_read, h.cache_read)
        + l.cache_write_5m_tokens * coalesce(f.cache_write_5m, h.cache_write_5m)
        + l.cache_write_1h_tokens * coalesce(f.cache_write_1h, h.cache_write_1h)
        + case
            when l.incomplete
              then coalesce(l.estimated_input_tokens, 0)
                  * greatest(coalesce(f.input, h.input), coalesce(f.cache_write_5m, h.cache_write_5m), coalesce(f.cache_write_1h, h.cache_write_1h))
                + l.max_tokens * coalesce(f.output, h.output)
            else 0
          end
      ) / 1000000 as bound
    from live as l
    cross join highest as h
    left join in_force as f on l.incomplete and f.model = l.model_responded
    where l.cost_usd is null
  ),
  windows as (
    select
      l.*,
      b.bound,
      p_user_id is not null and l.user_id = p_user_id and l.created_at >= p_day_start as in_user_day,
      l.created_at >= p_month_start as in_month,
      p_job_id is not null and l.job_id = p_job_id as in_job
    from live as l
    left join bounds as b on b.id = l.id
  ),
  totals as (
    select
      coalesce(sum(w.cost_usd) filter (where w.in_user_day), 0) as user_day_cost,
      count(*) filter (where w.in_user_day and w.cost_usd is null and not w.reservation) as user_day_unpriced,
      count(*) filter (where w.in_user_day and w.cost_usd is null) as user_day_with_bound,
      sum(w.bound) filter (where w.in_user_day) as user_day_bound,
      coalesce(sum(w.cost_usd) filter (where w.in_month), 0) as month_cost,
      count(*) filter (where w.in_month and w.cost_usd is null and not w.reservation) as month_unpriced,
      count(*) filter (where w.in_month and w.cost_usd is null) as month_with_bound,
      sum(w.bound) filter (where w.in_month) as month_bound,
      coalesce(sum(w.cost_usd) filter (where w.in_job), 0) as job_cost,
      count(*) filter (where w.in_job and w.cost_usd is null and not w.reservation) as job_unpriced,
      count(*) filter (where w.in_job and w.cost_usd is null) as job_with_bound,
      sum(w.bound) filter (where w.in_job) as job_bound
    from windows as w
  )
  select
    case when p_user_id is null then null else t.user_day_cost end,
    case when p_user_id is null then null else t.user_day_unpriced::integer end,
    case when p_user_id is null then null when t.user_day_with_bound = 0 then 0 else round(t.user_day_bound, 6) end,
    t.month_cost,
    t.month_unpriced::integer,
    case when t.month_with_bound = 0 then 0 else round(t.month_bound, 6) end,
    case when p_job_id is null then null else t.job_cost end,
    case when p_job_id is null then null else t.job_unpriced::integer end,
    case when p_job_id is null then null when t.job_with_bound = 0 then 0 else round(t.job_bound, 6) end
  from totals as t;
end;
$$;

comment on function public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid, jsonb) is
  'Cap totals for the gateway: cost, unpriced call count and an upper bound for unpriced usage and open reservations, per user day, month and job. Null where a window was not requested, or where a bound cannot be computed.';

create or replace function public.reserve_usage(
  p_id uuid,
  p_user_id uuid,
  p_task text,
  p_job_id uuid,
  p_effort public.llm_effort,
  p_prompt_version text,
  p_model_requested text,
  p_max_tokens integer,
  p_estimated_input_tokens integer,
  p_day_start timestamptz,
  p_month_start timestamptz,
  p_list_prices jsonb default null
)
returns table (
  user_day_usd numeric,
  user_day_unpriced integer,
  user_day_bound_usd numeric,
  month_usd numeric,
  month_unpriced integer,
  month_bound_usd numeric,
  job_usd numeric,
  job_unpriced integer,
  job_bound_usd numeric
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'reserve_usage needs READ COMMITTED isolation, not %', pg_catalog.current_setting('transaction_isolation')
      using errcode = 'feature_not_supported',
            hint = 'Call it as a statement of its own, outside a REPEATABLE READ or SERIALIZABLE transaction.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(7812739804795332453);

  insert into public.llm_usage (
    id, reservation, user_id, task, job_id, effort, prompt_version, model_requested, max_tokens, incomplete, estimated_input_tokens
  ) values (
    p_id, true, p_user_id, p_task, p_job_id, p_effort, p_prompt_version, p_model_requested, p_max_tokens, true, p_estimated_input_tokens
  )
  on conflict (id) do nothing;

  return query select * from public.usage_for_caps(p_day_start, p_month_start, p_user_id, p_job_id, p_id, p_list_prices);
end;
$$;

comment on function public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz, jsonb) is
  'Writes a reservation and returns usage_for_caps without it, one reservation at a time (advisory lock). Needs READ COMMITTED.';

revoke execute on function public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid, jsonb) from public;
revoke execute on function public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz, jsonb) from public;

do $$
declare
  f record;
  g record;
begin
  for f in select * from (values
    ('public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid)',
     'public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid, jsonb)'),
    ('public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz)',
     'public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz, jsonb)')
  ) as v(old, new)
  where pg_catalog.to_regprocedure(v.old) is not null
  loop
    for g in
      select a.grantee::regrole as grantee
        from pg_catalog.pg_proc as p, pg_catalog.aclexplode(p.proacl) as a
       where p.oid = pg_catalog.to_regprocedure(f.old) and a.privilege_type = 'EXECUTE'
         and a.grantee <> 0 and a.grantee <> p.proowner
    loop
      execute pg_catalog.format('grant execute on function %s to %s', f.new, g.grantee);
    end loop;
    execute pg_catalog.format('drop function %s', f.old);
    raise notice 'upgrade.sql: replaced %', f.old;
  end loop;
end;
$$;

revoke all on table public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps, public.llm_usage from public;
revoke insert, update, delete, truncate, references, trigger
  on public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps
  from :"app_role";
revoke update, delete, truncate, references, trigger on public.llm_usage from :"app_role";

select set_config('upgrade.app_role', :'app_role', false);
-- As schema.sql does, except for the application role when it is one of the two. It runs after the
-- block that moves the EXECUTE grants, which copies those of anon and authenticated as well.
do $$
declare
  r text;
begin
  if current_setting('upgrade.app_role') = 'anon' then
    raise exception 'upgrade.sql: anon cannot be the application role, because the publishable key in the browser resolves to it; give the gateway a role of its own';
  elsif current_setting('upgrade.app_role') = 'authenticated' then
    raise warning 'upgrade.sql: authenticated is the application role, so anyone with an account can still read the ledger and add rows to it; give the gateway a role of its own';
  end if;
  for r in
    select rolname from pg_catalog.pg_roles
     where rolname in ('anon', 'authenticated') and rolname <> current_setting('upgrade.app_role')
  loop
    execute pg_catalog.format('revoke all on table public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps, public.llm_usage from %I', r);
    execute pg_catalog.format('revoke execute on function public.require_current_price(), public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid, jsonb), public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz, jsonb) from %I', r);
  end loop;
end;
$$;

-- What the revokes above could not remove: a grant made by another role, or one of a role it
-- belongs to. The application role may read and append to the ledger; anon and authenticated, when
-- they are not that role, may do nothing. SELECT, INSERT, UPDATE and REFERENCES can be granted on
-- single columns, which has_table_privilege does not see.
do $$
declare
  app text := current_setting('upgrade.app_role');
  r text;
  left_over text;
begin
  for r in select rolname from pg_catalog.pg_roles where rolname in (app, 'anon', 'authenticated') order by rolname <> app, rolname loop
    select string_agg(distinct held.what, ', ' order by held.what) into left_over
      from pg_catalog.pg_roles as m, lateral (
        select t || ' ' || p as what
          from unnest(array['model_prices', 'llm_global_caps', 'llm_task_config', 'llm_account_caps', 'llm_usage']) t,
               unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
         where not (r = app and (p = 'SELECT' or (t = 'llm_usage' and p = 'INSERT')))
           and case when p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                    then pg_catalog.has_any_column_privilege(m.oid, 'public.' || t, p)
                    else pg_catalog.has_table_privilege(m.oid, 'public.' || t, p) end
        union all
        select f.proname || ' EXECUTE'
          from pg_catalog.pg_proc as f
         where r <> app and f.pronamespace = 'public'::regnamespace
           and f.proname in ('require_current_price', 'usage_for_caps', 'reserve_usage')
           and pg_catalog.has_function_privilege(m.oid, f.oid, 'EXECUTE')
      ) as held
     where pg_catalog.pg_has_role(r, m.oid, 'MEMBER');
    if left_over is not null then
      raise exception 'upgrade.sql: % can still %; revoke it as the role that granted it, or from the role it belongs to',
        r, left_over;
    end if;
  end loop;
end;
$$;

commit;
