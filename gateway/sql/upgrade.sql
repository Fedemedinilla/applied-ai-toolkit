-- Brings a database created from an older schema.sql up to the current rules, for installs that
-- predate them. schema.sql alone only covers new installs. It is safe to run more than once.
--   1. Adds each *_positive check that is missing, with the definition schema.sql gives it. A
--      zero or negative value already in the table fails the run, naming the check. A check that
--      exists under the same name with another definition, or not validated, also fails it.
--   2. Takes from the application role every write on the price and config tables and every
--      write but INSERT on llm_usage, TRIGGER and REFERENCES included, and repeats schema.sql's
--      revoke from PUBLIC. Prices are loaded with the migration or admin role, so the role that
--      makes calls cannot lower the price that values them, and the ledger stays append-only.
--      It grants nothing: give the reads with the grants at the end of schema.sql.
--   3. Fails if the role can still write, through a grant made by another role or one it
--      inherits. A revoke only removes grants made by the role that runs it.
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

revoke all on table public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps, public.llm_usage from public;
revoke insert, update, delete, truncate, references, trigger
  on public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps
  from :"app_role";
revoke update, delete, truncate, references, trigger on public.llm_usage from :"app_role";

-- What the revokes above could not remove: a grant made by another role, or one inherited.
select set_config('upgrade.app_role', :'app_role', false);
do $$
declare
  r text := current_setting('upgrade.app_role');
  left_over text;
begin
  select string_agg(t || ' ' || p, ', ' order by t, p) into left_over
    from unnest(array['model_prices', 'llm_global_caps', 'llm_task_config', 'llm_account_caps', 'llm_usage']) t,
         unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
   where pg_catalog.has_table_privilege(r, 'public.' || t, p)
     and not (t = 'llm_usage' and p = 'INSERT');
  if left_over is not null then
    raise exception 'upgrade.sql: % can still %; revoke it as the role that granted it, or from the role it inherits it from',
      r, left_over;
  end if;
end;
$$;

commit;
