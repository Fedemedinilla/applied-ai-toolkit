---
'@fedemedinilla/claude-gateway': minor
---

`sql/schema.sql` and `sql/upgrade.sql` now close the gateway's tables and functions to `anon` and `authenticated`. In a Supabase project, default privileges can grant both roles every new table and function of `public`, and the publishable key in the browser resolves to `anon`. The files revoked from `PUBLIC` only, which leaves those grants in place, so whoever opened the application could raise the caps, load a cheaper price, erase the counted spend or read every user's rows.

The SQL files are not in the npm tarball. If your ledger lives in a Supabase project, copy the current `upgrade.sql` from the repository and run it again. That includes a database where you already ran it for 0.2.0.

- **What it takes.** Every privilege of `anon` and `authenticated` on the five tables, and EXECUTE on the three functions. If you granted either role something on purpose, such as a SELECT that shows users their own rows, grant it again after the run. `service_role` keeps its grants.
- **If `app_role` is one of the two.** With `anon` the run now fails, because anyone who opens the application could read the ledger and fill the month. With `authenticated` it warns, and the role keeps its reads and its INSERT, so anyone with an account can still do both. Give the gateway a role of its own.
- **What now fails the run.** The last check also finds a write the application role holds on some columns only, or through a role it has to SET ROLE to. It also finds anything `anon` or `authenticated` can still do through a grant another role made. A database with such a leftover grant passed before. Now the run stops, changes nothing and names the grant; revoke it and run again.
- **If the gateway connects as `postgres`.** Where that role belongs to `service_role`, the run refuses it as `app_role`, as it did before, and changes nothing. Create a role for the gateway, run `upgrade.sql` with it as `app_role`, give it the grants at the end of `schema.sql` and move the connection to it. Until then, run this as `postgres` to close the tables to the browser. It works on a database of any version, and the functions fail for a role that cannot use the tables:

  ```sql
  revoke all on table public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps, public.llm_usage from anon, authenticated;
  ```

On a PostgreSQL without those two roles, the files take no other grant than before.
