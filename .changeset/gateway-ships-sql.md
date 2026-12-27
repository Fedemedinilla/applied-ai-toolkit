---
'@fedemedinilla/claude-gateway': minor
---

The package now ships `sql/schema.sql` and `sql/upgrade.sql`. Before, they had to be copied from the repository, which could give you the SQL of another version than the one installed. Now both come from the same release, under `node_modules/@fedemedinilla/claude-gateway/sql/`.
