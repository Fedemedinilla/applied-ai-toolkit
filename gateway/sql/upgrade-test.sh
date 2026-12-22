#!/usr/bin/env bash
# Checks sql/upgrade.sql, the migration for a database created from an older schema.sql. It builds
# that database in a scratch database: schema.sql with the eleven *_positive checks dropped,
# usage_for_caps and reserve_usage as they were before 0.2.0 (no p_list_prices, and the estimated
# input at the input price), and an application role that can write every table, TRIGGER and
# REFERENCES included, and run both functions. Then:
#   1. upgrade.sql adds every check back, on the same table and with the definition a fresh
#      schema.sql gives it;
#   2. the role keeps SELECT and, on llm_usage, INSERT, and loses every write;
#   3. a second run changes nothing, not even the checks' identity;
#   4. a zero price stops the run, which names the check;
#   5. a check already there with another definition stops the run;
#   6. a write the role still holds through another grantor, or through a role it belongs to,
#      stops the run, also when the grant covers one column only and when the role has to SET ROLE;
#   7. a run that fails after the checks were added leaves none of them (one transaction);
#   8. without -v app_role, the run fails and says so;
#   9. upgrade.sql leaves usage_for_caps and reserve_usage as a fresh schema.sql defines them:
#      the old signatures are gone, the role can still run both, the comments are schema.sql's,
#      a second run changes nothing, not even their oids, and a failed run leaves the old ones;
#  10. on a database with the default grants of a Supabase project, anon and authenticated lose
#      every privilege, and an application role that is one of the two keeps its reads, INSERT on
#      llm_usage and EXECUTE;
#  11. on that database service_role, the role of the secret key, keeps every privilege it had;
#  12. a grant that another role made to anon or authenticated stops the run, also when it covers
#      one column only or is EXECUTE on a function;
#  13. anon as the application role stops the run, and authenticated gets a warning;
#  14. the statement that the header of upgrade.sql gives to an install it refuses closes the
#      tables to anon and authenticated on the old database, and the upgrade still runs after it.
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
grantor="gateway_upgrade_grantor_$$"
group="gateway_upgrade_group_$$"
api_roles="" # anon, authenticated and service_role, when this script created them
tables="model_prices llm_global_caps llm_task_config llm_account_caps llm_usage"
checks="model_prices_input_positive model_prices_output_positive model_prices_cache_read_positive
model_prices_cache_write_5m_positive model_prices_cache_write_1h_positive
llm_global_caps_per_job_positive llm_global_caps_daily_positive llm_global_caps_monthly_positive
llm_account_caps_per_job_positive llm_account_caps_daily_positive llm_usage_max_tokens_positive"

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  for db in "$fresh" "$old"; do
    psql -X -q -d postgres -c "drop database if exists $db" >/dev/null || echo "upgrade-test.sh: could not drop $db" >&2
  done
  for r in "$role" "$grantor" "$group" $api_roles; do
    psql -X -q -d postgres -c "drop role if exists $r" >/dev/null || echo "upgrade-test.sh: could not drop role $r" >&2
  done
}
trap cleanup EXIT
fail() { echo "upgrade-test.sh: $*" >&2; exit 1; }

defs() { # table, name, definition and oid of each *_positive check, sorted
  q -d "$1" -c "select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) || ' ' || oid
    from pg_constraint where connamespace = 'public'::regnamespace and conname like '%\_positive' order by conname"
}
shape() { sed 's/ [0-9]*$//' <<<"$1"; } # defs without the oid
privs() { # every privilege a role (the application role by default) holds on the five tables, inherited ones included
  q -d "$old" -c "select string_agg(t || ':' || p, ' ' order by t, p) from
    unnest(string_to_array('$tables', ' ')) t,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
    where has_table_privilege('${1:-$role}', 'public.' || t, p)"
}
runs() { # the functions of the gateway a role can run
  q -d "$old" -c "select string_agg(proname, ' ' order by proname) from pg_proc
    where pronamespace = 'public'::regnamespace and has_function_privilege('$1', oid, 'EXECUTE')"
}
all_tables() { echo "$tables" | sed 's/[a-z_]*/public.&/g; s/ /, /g'; }
caps="public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid, jsonb)"
reserve="public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz, jsonb)"
old_caps="public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid)"
old_reserve="public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz)"
fns() { # every usage_for_caps and reserve_usage: signature, oid, ACL and comment, then its definition
  q -d "$1" -c "select string_agg(oid::regprocedure || ' ' || oid || ' ' || coalesce(proacl::text, '-') || ' '
      || coalesce(obj_description(oid, 'pg_proc'), '-') || chr(10) || pg_get_functiondef(oid), chr(10) order by oid::regprocedure::text)
    from pg_proc where pronamespace = 'public'::regnamespace and proname in ('usage_for_caps', 'reserve_usage')"
}
noids() { sed -E 's/^([a-z_.]+\([^)]*\)) [0-9]+ /\1 /' <<<"$1"; } # fns without the oids
old_functions() { # usage_for_caps and reserve_usage as before 0.2.0: no list prices, input at the input price
  q -d "$old" <<'SQL'
do $$
declare
  caps regprocedure := 'public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid, jsonb)';
  reserve regprocedure := 'public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz, jsonb)';
  caps_comment text := pg_catalog.obj_description(caps, 'pg_proc');
  reserve_comment text := pg_catalog.obj_description(reserve, 'pg_proc');
  defs text[] := array[pg_catalog.pg_get_functiondef(caps), pg_catalog.pg_get_functiondef(reserve)];
  edit record;
begin
  -- Each edit undoes one change of 0.2.0 in one of the two definitions (1 usage_for_caps, 2 reserve_usage).
  for edit in select * from (values
    (1, ', p_list_prices jsonb DEFAULT NULL::jsonb)', ')'),
    (1, 'coalesce(p_list_prices, ''[]''::jsonb)', '''[]''::jsonb'),
    (1, 'greatest(coalesce(f.input, h.input), coalesce(f.cache_write_5m, h.cache_write_5m), coalesce(f.cache_write_1h, h.cache_write_1h))',
      'coalesce(f.input, h.input)'),
    (2, ', p_list_prices jsonb DEFAULT NULL::jsonb)', ')'),
    (2, 'p_id, p_list_prices);', 'p_id);')
  ) as v(fn, find, put)
  loop
    if pg_catalog.strpos(defs[edit.fn], edit.find) = 0 then
      raise exception 'upgrade-test.sh: schema.sql has no "%" to undo; update old_functions()', edit.find;
    end if;
    defs[edit.fn] := pg_catalog.replace(defs[edit.fn], edit.find, edit.put);
  end loop;
  execute pg_catalog.format('drop function %s', reserve);
  execute pg_catalog.format('drop function %s', caps);
  execute defs[1];
  execute defs[2];
  execute pg_catalog.format('comment on function public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid) is %L', caps_comment);
  execute pg_catalog.format('comment on function public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz) is %L', reserve_comment);
  revoke execute on function public.usage_for_caps(timestamptz, timestamptz, uuid, uuid, uuid) from public;
  revoke execute on function public.reserve_usage(uuid, uuid, text, uuid, public.llm_effort, text, text, integer, integer, timestamptz, timestamptz) from public;
end;
$$;
SQL
}
build_old() {
  q -d postgres -c "drop database if exists $old" -c "create database $old"
  q -d "$old" -f "$here/schema.sql" >/dev/null
  for c in $checks; do
    table="$(q -d "$old" -c "select conrelid::regclass from pg_constraint where conname = '$c'")"
    q -d "$old" -c "alter table $table drop constraint $c"
  done
  old_functions
  q -d "$old" -c "grant all on $(all_tables) to $role" -c "grant execute on function $old_caps, $old_reserve to $role"
}
upgrade() { psql -X -q -v ON_ERROR_STOP=1 -v app_role="${1:-$role}" -d "$old" -f "$here/upgrade.sql" >/dev/null; }
no_checks() { local out; out="$(defs "$old")"; [ -z "$out" ] || fail "$1: checks were left behind: $out"; }

q -d postgres -c "create role $role nologin" -c "create role $grantor nologin" -c "create role $group nologin"
q -d postgres -c "create database $fresh"
q -d "$fresh" -f "$here/schema.sql" >/dev/null
want="$(shape "$(defs "$fresh")")"
[ "$(wc -l <<<"$want")" -eq 11 ] || fail "schema.sql has $(wc -l <<<"$want") *_positive checks, expected 11"
# The two functions as schema.sql defines them, with the EXECUTE grant it suggests for the role.
q -d "$fresh" -c "grant execute on function $caps, $reserve to $role"
want_fns="$(noids "$(fns "$fresh")")"

# 1 and 2
build_old
no_checks "the old database"
upgrade || fail "upgrade.sql failed on the old database"
after="$(defs "$old")"
[ "$(shape "$after")" = "$want" ] || fail "the checks after upgrade.sql differ from schema.sql:
$(diff <(echo "$want") <(shape "$after"))"
echo "upgrade-test.sh: 11 checks added, each on its table as schema.sql defines it"
got="$(privs)"
read_only="llm_account_caps:SELECT llm_global_caps:SELECT llm_task_config:SELECT llm_usage:INSERT llm_usage:SELECT model_prices:SELECT"
[ "$got" = "$read_only" ] || fail "role privileges after upgrade.sql: $got"
echo "upgrade-test.sh: the role reads every table and appends to the ledger, nothing more"

# 3
upgrade || fail "a second run of upgrade.sql failed"
[ "$(defs "$old")" = "$after" ] || fail "a second run changed the checks (oids included)"
[ "$(privs)" = "$got" ] || fail "a second run changed privileges: $(privs)"
echo "upgrade-test.sh: a second run changes nothing, not even the checks' oids"

# 4
build_old
q -d "$old" -c "insert into public.model_prices (model, valid_from, input, output, cache_read, cache_write_5m, cache_write_1h, source)
  values ('claude-sonnet-5-5', '2026-01-01T00:00:00Z', 0, 10, 0.2, 2.5, 4, 'zero input price')"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed over a zero price"; fi
grep -q model_prices_input_positive <<<"$err" || fail "the zero price error does not name the check: $err"
no_checks "after the zero price"
echo "upgrade-test.sh: a zero price stops the run and names the check"

# 5
build_old
q -d "$old" -c "alter table public.model_prices add constraint model_prices_input_positive check (input >= 0)"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql kept a check with another definition"; fi
grep -q "model_prices_input_positive exists as" <<<"$err" || fail "the wrong-definition error is not the expected one: $err"
echo "upgrade-test.sh: a check with another definition stops the run"

# 6, through another grantor
build_old
q -d "$old" -c "grant all on $(all_tables) to $grantor with grant option"
q -d "$old" -c "set role $grantor" -c "grant update on public.model_prices to $role"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed with an update granted by another role"; fi
grep -q "can still model_prices UPDATE" <<<"$err" || fail "the other-grantor error is not the expected one: $err"
no_checks "after the other-grantor failure"
# 6, through membership
build_old
q -d "$old" -c "grant trigger on public.llm_global_caps to $group" -c "grant $group to $role"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed with a trigger privilege inherited from a group"; fi
grep -q "can still llm_global_caps TRIGGER" <<<"$err" || fail "the inherited-privilege error is not the expected one: $err"
q -d postgres -c "revoke $group from $role"
# 6, on one column, through membership and through another grantor
build_old
q -d "$old" -c "grant update (monthly_usd) on public.llm_global_caps to $group" -c "grant $group to $role"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed with an update on one column inherited from a group"; fi
grep -q "can still llm_global_caps UPDATE" <<<"$err" || fail "the one-column error is not the expected one: $err"
q -d postgres -c "revoke $group from $role"
build_old
q -d "$old" -c "grant insert (model, valid_from) on public.model_prices to $grantor with grant option"
q -d "$old" -c "set role $grantor" -c "grant insert (model, valid_from) on public.model_prices to $role"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed with an insert on two columns granted by another role"; fi
grep -q "can still model_prices INSERT" <<<"$err" || fail "the column error of another grantor is not the expected one: $err"
# 6, through a group whose privileges the role gets only after SET ROLE
build_old
q -d "$old" -c "grant delete on public.llm_usage to $group" -c "grant $group to $role with inherit false"
if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed with a delete the role gets with SET ROLE"; fi
grep -q "can still llm_usage DELETE" <<<"$err" || fail "the SET ROLE error is not the expected one: $err"
q -d postgres -c "revoke $group from $role"
echo "upgrade-test.sh: a write left through another grantor or a group, on one column or after SET ROLE too, stops the run and is named"

# 7
build_old
if upgrade "gateway_upgrade_missing_$$" >/dev/null 2>&1; then fail "upgrade.sql passed with a role that does not exist"; fi
no_checks "after a failure past the checks"
echo "upgrade-test.sh: a failure after the checks were added leaves none of them"

# 8
build_old
if err="$(psql -X -q -v ON_ERROR_STOP=1 -d "$old" -f "$here/upgrade.sql" 2>&1)"; then
  fail "upgrade.sql passed without -v app_role"
fi
grep -q "app_role is not set" <<<"$err" || fail "the run without app_role failed for another reason: $err"
no_checks "without app_role"
echo "upgrade-test.sh: without -v app_role the run fails and says so"

# 9
build_old
before="$(fns "$old")"
[ "$(q -d "$old" -c "select to_regprocedure('$old_caps') is not null and to_regprocedure('$old_reserve') is not null
  and to_regprocedure('$caps') is null and to_regprocedure('$reserve') is null")" = t ] ||
  fail "the old database does not have the functions of before 0.2.0, and only those"
if upgrade "gateway_upgrade_missing_$$" >/dev/null 2>&1; then fail "upgrade.sql passed with a role that does not exist"; fi
[ "$(fns "$old")" = "$before" ] || fail "a failed run changed usage_for_caps or reserve_usage"
upgrade || fail "upgrade.sql failed on the old database"
after="$(fns "$old")"
[ "$(noids "$after")" = "$want_fns" ] || fail "usage_for_caps and reserve_usage after upgrade.sql differ from schema.sql:
$(diff <(echo "$want_fns") <(noids "$after"))"
q -d "$old" -c "set role $role" -c "select month_bound_usd from public.usage_for_caps(now(), now(), null, null, null, null)" >/dev/null ||
  fail "the role cannot run usage_for_caps after upgrade.sql"
upgrade || fail "a second run of upgrade.sql failed"
[ "$(fns "$old")" = "$after" ] || fail "a second run changed usage_for_caps or reserve_usage (oids included)"
echo "upgrade-test.sh: usage_for_caps and reserve_usage become the ones in schema.sql, the role keeps EXECUTE, and a failed run leaves the old ones"

# 10
for r in anon authenticated; do
  if [ -z "$(q -d postgres -c "select 1 from pg_roles where rolname = '$r'")" ]; then
    q -d postgres -c "create role $r nologin"
    api_roles="$api_roles $r"
  fi
done
supabase_grants() { # what the default privileges of a Supabase project leave, on the old objects and on new ones
  q -d "$old" -c "grant all on $(all_tables) to anon, authenticated" \
    -c "grant execute on function public.require_current_price(), $old_caps, $old_reserve to anon, authenticated" \
    -c "alter default privileges in schema public grant execute on functions to anon, authenticated"
}
build_old
supabase_grants
upgrade || fail "upgrade.sql failed on a database with the default grants of Supabase"
for r in anon authenticated; do
  [ -z "$(privs "$r")$(runs "$r")" ] || fail "$r after upgrade.sql still has: $(privs "$r") $(runs "$r")"
done
[ "$(privs)" = "$read_only" ] || fail "role privileges after upgrade.sql on a database with the default grants of Supabase: $(privs)"
build_old
supabase_grants
upgrade authenticated || fail "upgrade.sql failed with authenticated as the application role"
[ -z "$(privs anon)$(runs anon)" ] || fail "anon after upgrade.sql still has: $(privs anon) $(runs anon)"
[ "$(privs authenticated)" = "$read_only" ] || fail "authenticated as the application role, after upgrade.sql: $(privs authenticated)"
[ "$(runs authenticated)" = "require_current_price reserve_usage usage_for_caps" ] ||
  fail "authenticated as the application role can run: $(runs authenticated)"
echo "upgrade-test.sh: anon and authenticated lose everything, unless one is the application role, which keeps its reads and INSERT on the ledger"

# 11
if [ -z "$(q -d postgres -c "select 1 from pg_roles where rolname = 'service_role'")" ]; then
  q -d postgres -c "create role service_role nologin"
  api_roles="$api_roles service_role"
fi
build_old
supabase_grants
q -d "$old" -c "grant all on $(all_tables) to service_role" \
  -c "grant execute on function public.require_current_price(), $old_caps, $old_reserve to service_role"
before="$(privs service_role) $(runs service_role)"
grep -q "llm_usage:SELECT.* reserve_usage usage_for_caps" <<<"$before" || fail "service_role starts without its grants: $before"
upgrade || fail "upgrade.sql failed on a database with the default grants of Supabase"
[ "$(privs service_role) $(runs service_role)" = "$before" ] ||
  fail "service_role had $before, and after upgrade.sql has: $(privs service_role) $(runs service_role)"
echo "upgrade-test.sh: service_role keeps its grants"

# 12
for grant in "select on public.llm_usage|anon|llm_usage SELECT" \
  "update (monthly_usd) on public.llm_global_caps|authenticated|llm_global_caps UPDATE" \
  "execute on function public.require_current_price()|anon|require_current_price EXECUTE"; do
  IFS='|' read -r what who named <<<"$grant"
  build_old
  supabase_grants
  q -d "$old" -c "grant $what to $grantor with grant option"
  q -d "$old" -c "set role $grantor" -c "grant $what to $who"
  if err="$(upgrade 2>&1)"; then fail "upgrade.sql passed with $what granted to $who by another role"; fi
  grep -q "$who can still $named" <<<"$err" || fail "the error for $what granted to $who is not the expected one: $err"
done
echo "upgrade-test.sh: a grant to anon or authenticated by another role stops the run and is named"

# 13
build_old
supabase_grants
if err="$(upgrade anon 2>&1)"; then fail "upgrade.sql passed with anon as the application role"; fi
grep -q "anon cannot be the application role" <<<"$err" || fail "the error for anon as the application role is not the expected one: $err"
no_checks "after refusing anon"
err="$(upgrade authenticated 2>&1)" || fail "upgrade.sql failed with authenticated as the application role: $err"
grep -q "WARNING:.*authenticated" <<<"$err" || fail "upgrade.sql gave no warning for authenticated as the application role: $err"
echo "upgrade-test.sh: anon as the application role stops the run, and authenticated gets a warning"

# 14
close="$(sed -n 's/^--   \(revoke all on table .* from anon, authenticated;\)$/\1/p' "$here/upgrade.sql")"
[ -n "$close" ] || fail "the header of upgrade.sql has no statement that closes the tables to anon and authenticated"
build_old
supabase_grants
q -d "$old" -c "$close" || fail "the statement in the header of upgrade.sql fails on the old database"
for r in anon authenticated; do
  [ -z "$(privs "$r")" ] || fail "$r after the statement in the header of upgrade.sql still has: $(privs "$r")"
  for call in "public.usage_for_caps(now(), now())" "public.reserve_usage(gen_random_uuid(), null, 'x', null, 'low', 'x', 'x', 1, 1, now(), now())"; do
    if err="$(q -d "$old" -c "set role $r" -c "select * from $call" 2>&1)"; then fail "$r can still run $call"; fi
    grep -q "permission denied for table" <<<"$err" || fail "$call as $r failed for another reason: $err"
  done
done
upgrade || fail "upgrade.sql failed after the statement in its header"
echo "upgrade-test.sh: the statement in the header of upgrade.sql closes the old database, and the upgrade runs after it"
