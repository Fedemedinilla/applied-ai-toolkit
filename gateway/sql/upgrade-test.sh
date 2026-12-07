#!/usr/bin/env bash
# Checks sql/upgrade.sql, the migration for a database created from an older schema.sql. It builds
# that database in a scratch database: schema.sql with the eleven *_positive checks dropped, and an
# application role that can write prices and update or delete ledger rows. Then:
#   1. upgrade.sql adds every check back, with the definition a fresh schema.sql gives it;
#   2. the role keeps SELECT on model_prices and SELECT, INSERT on llm_usage, and loses the rest;
#   3. a second run changes nothing and still exits 0;
#   4. with a zero price in the table, the run fails and leaves the database as it was;
#   5. without -v app_role, the run fails.
# Connection through the libpq variables, with a role that can create databases and roles. From
# the repository root:
#
#   PGHOST=localhost PGUSER=postgres bash gateway/sql/upgrade-test.sh
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"

here="$(cd "$(dirname "$0")" && pwd)"
fresh="gateway_upgrade_fresh_$$"
old="gateway_upgrade_old_$$"
role="gateway_upgrade_app_$$"
checks="model_prices_input_positive model_prices_output_positive model_prices_cache_read_positive
model_prices_cache_write_5m_positive model_prices_cache_write_1h_positive
llm_global_caps_per_job_positive llm_global_caps_daily_positive llm_global_caps_monthly_positive
llm_account_caps_per_job_positive llm_account_caps_daily_positive llm_usage_max_tokens_positive"

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  psql -X -q -d postgres -c "drop database if exists $fresh" -c "drop database if exists $old" >/dev/null 2>&1 || true
  psql -X -q -d postgres -c "drop role if exists $role" >/dev/null 2>&1 || true
}
trap cleanup EXIT
fail() { echo "upgrade-test.sh: $*" >&2; exit 1; }

defs() { # name and definition of each *_positive check, one per line, sorted
  q -d "$1" -c "select conname || ' ' || pg_get_constraintdef(oid) from pg_constraint
    where connamespace = 'public'::regnamespace and conname like '%\_positive' order by conname"
}
privs() { # what the role may do on the two tables
  q -d "$old" -c "select string_agg(t || ':' || p, ' ' order by t, p) from
    unnest(array['model_prices', 'llm_usage']) t,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
    where has_table_privilege('$role', 'public.' || t, p)"
}
build_old() {
  q -d postgres -c "drop database if exists $old" -c "create database $old"
  q -d "$old" -f "$here/schema.sql" >/dev/null
  for c in $checks; do
    table="$(q -d "$old" -c "select conrelid::regclass from pg_constraint where conname = '$c'")"
    q -d "$old" -c "alter table $table drop constraint $c"
  done
  q -d "$old" -c "grant select, insert, update, delete on public.model_prices to $role" \
    -c "grant select, insert, update, delete, truncate on public.llm_usage to $role"
}
upgrade() { psql -X -q -v ON_ERROR_STOP=1 -v app_role="$role" -d "$old" -f "$here/upgrade.sql" >/dev/null; }

q -d postgres -c "create role $role nologin"
q -d postgres -c "create database $fresh"
q -d "$fresh" -f "$here/schema.sql" >/dev/null
want="$(defs "$fresh")"
[ "$(echo "$want" | wc -l)" -eq 11 ] || fail "schema.sql has $(echo "$want" | wc -l) *_positive checks, expected 11"

build_old
[ -z "$(defs "$old")" ] || fail "the old database still has *_positive checks"
upgrade || fail "upgrade.sql failed on the old database"
[ "$(defs "$old")" = "$want" ] || fail "the checks after upgrade.sql differ from schema.sql:
$(diff <(echo "$want") <(defs "$old"))"
echo "upgrade-test.sh: 11 checks added, each as schema.sql defines it"

got="$(privs)"
[ "$got" = "llm_usage:INSERT llm_usage:SELECT model_prices:SELECT" ] || fail "role privileges after upgrade.sql: $got"
echo "upgrade-test.sh: the role reads prices and appends to the ledger, nothing more"

upgrade || fail "a second run of upgrade.sql failed"
[ "$(defs "$old")" = "$want" ] && [ "$(privs)" = "$got" ] || fail "a second run changed the database"
echo "upgrade-test.sh: a second run changes nothing"

build_old
q -d "$old" -c "insert into public.model_prices (model, valid_from, input, output, cache_read, cache_write_5m, cache_write_1h, source)
  values ('claude-sonnet-5-5', '2026-01-01T00:00:00Z', 0, 10, 0.2, 2.5, 4, 'zero input price')"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed over a zero price"; fi
echo "$err" | grep -q model_prices_input_positive || fail "the error does not name the check: $err"
[ -z "$(defs "$old")" ] || fail "the failed run left checks behind"
[ "$(privs)" = "llm_usage:DELETE llm_usage:INSERT llm_usage:SELECT llm_usage:TRUNCATE llm_usage:UPDATE model_prices:DELETE model_prices:INSERT model_prices:SELECT model_prices:UPDATE" ] \
  || fail "the failed run changed privileges: $(privs)"
echo "upgrade-test.sh: a zero price stops the run, names the check and changes nothing"

if psql -X -q -v ON_ERROR_STOP=1 -d "$old" -f "$here/upgrade.sql" >/dev/null 2>&1; then
  fail "upgrade.sql passed without -v app_role"
fi
echo "upgrade-test.sh: without -v app_role the run fails"
