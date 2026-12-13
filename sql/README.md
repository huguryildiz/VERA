# SQL

The database schema for VERA. The files in `migrations/` are the source of truth: each one holds the final state of one subsystem, and they are applied in numeric order to a fresh database. Design notes (tenancy, RLS, the period snapshot model, audit chain) live in [docs/DESIGN.md](../docs/DESIGN.md).

## Layout

| Path | Holds |
|---|---|
| `migrations/` | Snapshot migrations, applied in order (`006a` before `006b`) |
| `tests/` | pgTAP tests. How to run them: [tests/RUNNING.md](tests/RUNNING.md) |
| `seeds/demo_seed.sql` | Generated demo data. Never run it by hand; regenerate it with `node scripts/generate_demo_seed.js` |

## Migration modules

| File | Subsystem |
|---|---|
| `000_dev_teardown.sql` | Drops everything. Disposable dev/test databases only, never prod or demo |
| `001_extensions.sql` | Extensions (`pgcrypto`, `uuid-ossp`, pgTAP in schema `tap`) |
| `002_tables.sql` | Tables, enums, views, indexes, Realtime publication, inline config rows |
| `003_helpers_and_triggers.sql` | Auth helpers, trigger functions and their attachments |
| `004_rls.sql` | Row-level security policies |
| `005_rpcs_jury.sql` | Jury RPCs: entry token, PIN, scoring, submission, feedback |
| `006a_rpcs_admin.sql` | Admin RPCs, part A: jurors, organizations, entry tokens, period publish/close, public stats |
| `006b_rpcs_admin.sql` | Admin RPCs, part B: period snapshot, system config, audit writes, public auth, join requests, team management |
| `007_identity.sql` | Admin sessions and invite flow |
| `008_platform.sql` | Platform settings, maintenance, backups, cron jobs, built-in frameworks |
| `009_audit.sql` | Audit backfills, hash chain, verifier, anomaly sweep, audited mutation RPCs |
| `010_audit_known_breaks.sql` | One-time data: investigated production hash-chain breaks. Does nothing on other databases |

To find where a table or RPC is defined, search the files: `grep -n "rpc_name" sql/migrations/*.sql`.

## Changing the schema

- Edit the module that owns the object. Do not add patch files. A new file is only for a new subsystem or a one-time production data migration.
- Backfills must be idempotent (`WHERE column IS NULL`).
- Apply every changed block to both production and demo in the same step, through the Supabase MCP tools.
- Rebuild every module on a fresh database and run pgTAP before you commit.
- Add or change a row in the module table above when a file is added or its scope changes.

The full workflow, including recovery from a partial apply, is in [docs/DESIGN.md](../docs/DESIGN.md#143-migration-workflow).

## Fresh database

```bash
for f in sql/migrations/[0-9][0-9][0-9]*_*.sql; do
  [[ "$f" == *000_dev_teardown* ]] && continue
  psql "$DATABASE_URL" -f "$f"
done
```

`008` and `009` need Vault entries and Edge Function secrets for their cron jobs. The setup steps are in the comments next to each cron job in those files, and in [docs/DESIGN.md](../docs/DESIGN.md).
