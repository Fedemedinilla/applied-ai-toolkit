-- Brings a database created from an older schema.sql up to the current rules, for installs that
-- predate them. schema.sql alone only covers new installs. It is safe to run more than once.
--   1. Adds each *_positive check that is missing, with the definition schema.sql gives it. A
--      zero or negative value already in the table fails the run, naming the check.
--   2. Leaves the application role SELECT on model_prices and SELECT, INSERT on llm_usage, as the
--      grants at the end of schema.sql suggest. Prices are loaded with the migration or admin
--      role, so the role that makes calls cannot lower the price that values them, and the ledger
--      stays append-only.
-- Everything runs in one transaction: on any error nothing changes. From the repository root:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v app_role=app_server -f gateway/sql/upgrade.sql
--
-- gateway/sql/upgrade-test.sh checks it against a database built the old way.

\set ON_ERROR_STOP on
\if :{?app_role}
\else
  \echo 'upgrade.sql: pass the application role with -v app_role=<role>'
  \set ON_ERROR_STOP on
  do $$ begin raise exception 'upgrade.sql: app_role is not set'; end $$;
\endif

begin;

do $$
declare
  c record;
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
    if not exists (select 1 from pg_catalog.pg_constraint
                   where conrelid = c.tbl::regclass and conname = c.name) then
      execute format('alter table %s add constraint %I check (%s)', c.tbl, c.name, c.expr);
      raise notice 'upgrade.sql: added %', c.name;
    end if;
  end loop;
end;
$$;

revoke insert, update, delete, truncate on public.model_prices from :"app_role";
revoke update, delete, truncate on public.llm_usage from :"app_role";

commit;
