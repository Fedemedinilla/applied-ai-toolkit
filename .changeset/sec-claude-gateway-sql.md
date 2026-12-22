---
'@fedemedinilla/claude-gateway': minor
---

`sql/schema.sql` and `sql/upgrade.sql` now close the gateway's tables and functions to `anon` and `authenticated`. In a Supabase project, default privileges can grant both roles every new table and function of `public`, and the publishable key in the browser resolves to `anon`. The files revoked from `PUBLIC` only, which leaves those grants in place, so whoever opened the application could raise the caps, load a cheaper price, erase the counted spend or read every user's rows.

The SQL files are not in the npm tarball. If your ledger lives in a Supabase project, copy the current `upgrade.sql` from the repository and run it again. That includes a database where you already ran it for 0.2.0.

- **What it takes.** Every privilege of `anon` and `authenticated` on the five tables, and EXECUTE on the three functions. If the role you pass as `app_role` is one of the two, it keeps its reads and its INSERT on the ledger. If you granted either role something on purpose, such as a SELECT that shows users their own rows, grant it again after the run. `service_role` keeps its grants.
- **What now fails the run.** The last check also finds a write the application role holds on some columns only, or through a role it has to SET ROLE to. A database with such a leftover grant passed before. Now the run stops, changes nothing and names the write; revoke it and run again.
- **If the gateway connects as `postgres`.** Where that role belongs to `service_role`, the run refuses it as `app_role`, as it did before, and changes nothing. Give the gateway a role of its own with the grants at the end of `schema.sql`. Until then, run the `do` block at the end of `schema.sql` by itself to close `anon` and `authenticated`.

A plain PostgreSQL without those two roles sees no change in its grants.
