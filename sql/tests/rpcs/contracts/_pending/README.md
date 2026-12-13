# Quarantined contract tests

Tests in this folder do not run in CI, and the coverage gates (`check:rpc-tests`, `check:audit-rpc-tests`) ignore them. A test here does not count as coverage for its RPC.

Use this folder only when the RPC itself is mid-change and the test cannot be written yet. If the test is wrong (argument names, error shape, missing seed data), fix it in place instead.

To bring a test back:

1. Read the RPC body in `sql/migrations/` and match its signature, error codes and return shape.
2. Use the shared fixtures in `sql/tests/_helpers.sql`. Insert rows into privileged tables before any `become_*()` call.
3. If the RPC needs an optional extension (`pg_cron`, `pg_net`), make the test skip when the function is missing. Do not use psql `\if` or `\gset`; `pg_prove` fails on them.
4. Check that `plan(N)` matches the number of assertions.
5. Move the file back to `sql/tests/rpcs/contracts/` and run it with `pg_prove`.
