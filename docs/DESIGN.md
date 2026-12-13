# VERA Design

VERA is a multi-tenant academic jury evaluation platform. Jurors score capstone projects on any device; admins manage organizations, evaluation periods, rubrics, projects, jurors, analytics and the audit trail. The app is React + Vite on Vercel, backed by Supabase (Postgres with row-level security, Realtime, Edge Functions).

This file is the single technical reference: architecture, security, data rules, testing, deployment, operations, runbooks and decision records. The product tour with screenshots is in [USER-GUIDE.md](USER-GUIDE.md). See [Contributing rules](#122-contributing-rules) for the development workflow.

## Keeping this file current

- Change this file in the same commit as the behavior it describes.
- State the rule and point to the file that holds a value (threshold, default, catalog, schedule). Do not copy the value, so the code stays the only source.
- Put every repo path, RPC, table, function and env var name in backticks or a link. `npm run check:docs` checks that each one still exists, and CI runs it.
- Add no other Markdown files under `docs/`.
- Never edit an accepted decision record in [Appendix A](#appendix-a-decision-records). Add a new record that supersedes it.

## Contents

- [1. Overview](#1-overview)
- [2. Architecture](#2-architecture)
- [3. Multi-tenancy and auth](#3-multi-tenancy-and-auth)
- [4. Security model](#4-security-model)
- [5. Period lifecycle](#5-period-lifecycle)
- [6. Framework outcomes and scoring](#6-framework-outcomes-and-scoring)
- [7. Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email)
- [8. Storage policy](#8-storage-policy)
- [9. Audit system](#9-audit-system)
- [10. Data retention and privacy](#10-data-retention-and-privacy)
- [11. Testing](#11-testing)
- [12. Development workflow](#12-development-workflow)
- [13. Environment variables](#13-environment-variables)
- [14. Deployment and migrations](#14-deployment-and-migrations)
- [15. Operations](#15-operations)
- [16. Runbooks](#16-runbooks)
- [17. Known limitations](#17-known-limitations)
- [18. Glossary](#18-glossary)
- [Appendix A. Decision records](#appendix-a-decision-records)

---

## 1. Overview

VERA is a multi-tenant platform for academic jury evaluation. Jurors score student projects (capstone designs, competitions, research fairs) against a rubric. Admins manage organizations, evaluation periods, projects, jurors, criteria, outcomes and analytics. Each organization is a tenant, and its data is isolated from every other tenant in the database.

### 1.1 Actors

| Actor | Identity | Scope |
| --- | --- | --- |
| Super-admin | Supabase Auth user with a `memberships` row whose `organization_id` is NULL and `role` is `super_admin` | Whole platform: all organizations, platform settings, unlock approvals, governance |
| Org admin (tenant admin) | Supabase Auth user with an active `memberships` row for one organization, `role` = `org_admin` | That organization's data only |
| Owner | The org admin whose membership has `is_owner = true` (at most one per organization) | Org admin rights plus team management |
| Juror | No Auth account. Holds an entry token, a name + affiliation identity and a PIN | One evaluation period |
| Demo visitor | Auto-login into the `/demo` namespace | The demo Supabase project only |

### 1.2 Technology stack

- **Frontend:** single-page React app built with Vite, routed by React Router v6, hosted on Vercel.
- **Backend:** Supabase. Postgres holds all data and enforces tenancy with Row Level Security (RLS). PostgREST exposes tables and RPC functions (named with an rpc_ prefix). Supabase Auth issues admin JWTs. Realtime pushes score changes to the admin panel. Deno Edge Functions handle email, privileged actions, webhooks and scheduled jobs.
- **Email:** Resend, called from Edge Functions.
- **Two Supabase projects:** vera-prod and vera-demo. The URL path selects which one the browser talks to (see [URL routing](#23-url-routing)). Every SQL change and Edge Function deploy goes to both in the same step.
- There is no custom application server.

### 1.3 Repository map

| Path | Contents |
| --- | --- |
| `src/` | React app (see [Frontend structure](#22-frontend-structure)) |
| `sql/migrations/` | Snapshot migrations 000–010, the schema source of truth. Module map in [sql/README.md](../sql/README.md) |
| `sql/tests/` | pgTAP tests: RPC contracts, RLS isolation, triggers |
| `supabase/functions/` | Edge Functions, one folder each, plus `_shared/` helpers, `_test/` harness and `_preview/` email preview |
| `e2e/` | Playwright end-to-end specs |
| `scripts/` | CI drift checks (check-*.mjs files) and the demo seed generator `scripts/generate_demo_seed.js` |
| `docs/` | This document, the user guide and assets. `docs/tutorials/_images/` holds the user-guide screenshots, written by `npm run screenshots`. |

## 2. Architecture

### 2.1 System shape

The browser talks to Supabase through three channels. All three go through the API layer in `src/shared/api/`.

1. **PostgREST table access.** Admin API modules read and write tables directly with `supabase.from(...)`. RLS policies filter every row by tenant.
2. **PostgREST RPCs.** RPC functions in Postgres handle multi-step or privileged work (publish a period, jury scoring, aggregation, audit writes). They are `SECURITY DEFINER` and check the caller themselves.
3. **Edge Functions.** Called through `invokeEdgeFunction` in [invokeEdgeFunction.js](../src/shared/api/core/invokeEdgeFunction.js), always with POST. They send email and do work that needs the service role after an explicit caller check.

Realtime subscriptions are the fourth, read-only channel. They tell the admin panel when to refetch.

```text
Component / hook
  → src/shared/api/<module>.js           (field mapping, error normalization)
    → supabase.from(...)  |  supabase.rpc("rpc_...")  |  invokeEdgeFunction(...)
      → Kong gateway → PostgREST → Postgres (RLS + SECURITY DEFINER checks)
      → Kong gateway → Edge Function (own auth check → service role)
```

The browser keeps no data cache. Every page mount refetches from the server ([ADR-0002](#adr-0002-no-client-side-data-caching)).

### 2.2 Frontend structure

```text
src/
├── router.jsx           React Router v6 route tree (createBrowserRouter)
├── main.jsx             App entry
├── layouts/             RootLayout, AuthRouteLayout, AdminRouteLayout, DemoLayout
├── landing/             Public landing page and editorial styles in styles/
├── auth/
│   ├── features/        login, register, forgot/reset password, verify-email,
│   │                    invite, complete-profile, pending-review, grace-lock
│   └── shared/          AuthProvider, AuthGuard, SecurityPolicyContext
├── jury/
│   ├── JuryGatePage.jsx Entry-token verification at /eval
│   ├── JuryFlow.jsx     Step orchestrator, keeps step and URL in sync
│   ├── features/        One folder per jury step (UI only)
│   └── shared/          useJuryState orchestrator, sub-hooks, JuryGuard
├── admin/
│   ├── features/        One folder per admin page: page, drawers, hooks, tests
│   ├── shared/          Cross-feature hooks and components (useAdminData, useAdminRealtime, JurorBadge, …)
│   ├── layout/          Sidebar and header chrome
│   ├── analytics/       Dataset and export helpers for the Analytics page
│   ├── selectors/       Derived-state selectors
│   └── utils/           audit helpers, teamMemberNames, persist, sorting helpers
├── charts/              Chart components
├── shared/
│   ├── periodSelection.js  Default period selection across admin, jury and demo
│   ├── api/             The only data-access layer
│   ├── criteria/        Criteria normalization and validation
│   ├── lib/             supabaseClient (Proxy), environment
│   ├── storage/         keys.js, juryStorage, adminStorage
│   ├── theme/           ThemeProvider
│   ├── hooks/, ui/      Shared hooks and UI components (FbAlert, CustomSelect, …)
├── styles/              CSS per area plus variables.css tokens
└── test/                qaTest helper and qa-catalog.json
```

#### Shared imports

Keep page-specific helpers and tests beside the page. Shared code inside an area may use area utilities. Keep imports from feature folders out of shared code. Global shared code also stays independent of admin, auth, jury and landing. DemoAdminLoader retains its existing auth context import. The admin API under `src/shared/api/admin/` belongs to the shared layer.

[check-shared-imports.mjs](../scripts/check-shared-imports.mjs) checks direct JS and TypeScript imports, re-exports and literal dynamic imports in shared source folders. Use explicit paths instead of computed imports or module globs. The check skips `__tests__` directories and files with a `.test` or `.spec` suffix before the extension.

#### API layer

- [src/shared/api/index.js](../src/shared/api/index.js) re-exports every wrapper. Import from here.
- `src/shared/api/admin/` holds one module per admin domain. The folder listing is the catalog.
- [juryApi.js](../src/shared/api/juryApi.js) wraps the jury RPCs.
- [fieldMapping.js](../src/shared/api/fieldMapping.js) translates legacy score column names between UI and DB (`design` ↔ `written`, `delivery` ↔ `oral`). Test after any change.
- [core/client.js](../src/shared/api/core/client.js) re-exports the Proxy client.
- Rule: components and hooks call the API layer, not `supabase` directly. A few files still call the client directly: [AuthProvider.jsx](../src/auth/shared/AuthProvider.jsx), [InviteAcceptScreen.jsx](../src/auth/features/invite/InviteAcceptScreen.jsx), [SettingsPage.jsx](../src/admin/features/settings/SettingsPage.jsx), [GovernanceDrawers.jsx](../src/admin/features/organizations/GovernanceDrawers.jsx) and [DemoAdminLoader.jsx](../src/shared/ui/DemoAdminLoader.jsx). Do not add more.
- When an API response shape changes, update every call site that maps its fields.

#### Jury flow

[useJuryState.js](../src/jury/shared/useJuryState.js) orchestrates the jury flow. It composes sub-hooks in `src/jury/shared/` (identity, session, loading, scoring, edit state, workflow, autosave) and handler hooks split by concern. Step components in `src/jury/features/` receive state and callbacks only.

Score write strategy:

- `onChange` updates React state only.
- `onBlur` calls `writeGroup(pid)`, which upserts that project's scores through `rpc_jury_upsert_score`.
- Group navigation and the `visibilitychange` event also save.
- `lastWrittenRef` deduplicates identical writes.
- A per-keystroke comment draft in browser storage covers a device crash before blur (see [Storage policy](#8-storage-policy)).

#### Admin panel

[AdminRouteLayout.jsx](../src/layouts/AdminRouteLayout.jsx) is the auth gate and chrome for `/admin/*`. Each admin page lives in its own folder under `src/admin/features/`. [useAdminData.js](../src/admin/shared/useAdminData.js) loads period, project and juror summaries from the server-side aggregation RPCs `rpc_admin_period_summary`, `rpc_admin_project_summary` and `rpc_admin_juror_summary`. It does not re-aggregate on the client. [useAdminRealtime.js](../src/admin/shared/useAdminRealtime.js) holds the score-cluster Realtime subscription.

#### Realtime

The admin panel subscribes to score-related tables (`score_sheets`, `score_sheet_items`, `juror_period_auth`, `projects`; the list is in `useAdminRealtime.js`). Realtime rules from the project conventions:

- Every `supabase.channel()` is removed in the same `useEffect` cleanup.
- Channel names are fixed strings.
- Events are coalesced (a set of changed tables over a short window) before one refetch. No `setState` per event.
- Subscriptions are skipped when `import.meta.env.VITE_E2E` is set.
- No subscriptions to audit, lookup, membership/organization or high-frequency tables.

Visible admin pages batch score events and fetch affected sheets within the selected period. [useAdminRealtime.js](../src/admin/shared/useAdminRealtime.js) requests full reconciliation on reconnect, deletes, oversized batches or unknown IDs. [useAdminData.js](../src/admin/shared/useAdminData.js) requires a matching baseline before merging rows. Summaries still come from the server.

[MaintenanceGate.jsx](../src/components/MaintenanceGate.jsx) reserves the maintenance subscription for admin paths. Other routes detect changes on their next poll. Maintenance and [jury lock checks](../src/jury/shared/useJuryEditState.js) pause while hidden and refresh when visible. Database write checks remain authoritative.

### 2.3 URL routing

#### Environment by pathname

The URL path alone selects the Supabase project ([ADR-0001](#adr-0001-pathname-based-environment-routing)):

```text
/demo or /demo/*   → demo Supabase project
everything else    → production Supabase project
```

`resolveEnvironment()` in [environment.js](../src/shared/lib/environment.js) applies this rule. The exported `supabase` in [supabaseClient.js](../src/shared/lib/supabaseClient.js) is a Proxy that calls `resolveEnvironment()` on every access and delegates to the prod or demo client. No query parameter or session storage takes part. The demo client reads `VITE_DEMO_SUPABASE_URL` and `VITE_DEMO_SUPABASE_ANON_KEY`, and falls back to the prod values when they are unset.

#### Route tree

[router.jsx](../src/router.jsx) is the source of truth. Its shape:

```text
/                        LandingPage
/login, /register, /forgot-password, /reset-password,
/verify-email, /invite/accept
                         Auth screens (AuthRouteLayout)
/eval                    JuryGatePage: entry token from ?t=TOKEN or a pasted link
/jury/*                  JuryGuard → JuryFlow
                         steps: arrival → identity → period → pin | pin-reveal
                                → progress → evaluate → complete; also locked
/admin/*                 AdminRouteLayout; one child route per admin page
/demo                    DemoAdminLoader: auto-login, then /demo/admin/overview
/demo/*                  Same tree as above, mirrored under /demo (DemoLayout)
/jury-entry              Legacy redirect → /jury
/admin/unlock-requests   Legacy redirect → /admin/organizations
*                        Redirect → /
```

`/jury` and `/admin` index routes redirect to `arrival` and `overview`.

#### Guards and layouts

| Component | Scope | Role |
| --- | --- | --- |
| `RootLayout` | All routes | Top-level shell |
| `AuthRouteLayout` | Standalone auth screens | Thin pass-through |
| `AdminRouteLayout` | `/admin/*`, `/demo/admin/*` | Auth and membership gates, sidebar/header, setup-wizard redirect |
| `DemoLayout` | `/demo/*` | Pass-through; environment comes from the path |
| [JuryGuard.jsx](../src/jury/shared/JuryGuard.jsx) | `/jury/*`, `/demo/jury/*` | Reads the jury access grant from browser storage (`getJuryAccess()`). Without one it redirects to `/eval` or `/demo/eval` |

#### Entry points

| Trigger | URL | Project |
| --- | --- | --- |
| QR code or invitation link | `/eval?t=TOKEN` | prod |
| Landing "Enter Code" | `/eval` | prod |
| Landing demo button | `/demo/eval?t=TOKEN` (token from `VITE_DEMO_ENTRY_TOKEN`) | demo |
| Admin sign-in | `/login` → `/admin/overview` | prod |
| Demo admin | `/demo` → `/demo/admin/overview` | demo |
| Admin invitation email | `/invite/accept` | prod |

### 2.4 Request trace: an admin opens the Jurors page

This trace shows every point where tenant scope is enforced.

1. [JurorsPage.jsx](../src/admin/features/jurors/JurorsPage.jsx) mounts. Its hook [useManageJurors.js](../src/admin/features/jurors/useManageJurors.js) requests data. Nothing is cached, so this happens on every mount.
2. The hook calls the jurors wrapper in `src/shared/api/admin/`. The wrapper queries `jurors` and `juror_period_auth` with `supabase.from(...)`.
3. The Proxy client picks the prod or demo project from the path and sends the request with the admin's JWT in `Authorization`. Supabase Auth refreshes the JWT transparently.
4. Kong validates the JWT and forwards to PostgREST.
5. Postgres applies the `jurors_select` RLS policy. A tenant admin sees only rows of organizations where they hold an active membership. A super-admin sees all rows.
6. The wrapper applies field mapping and returns. The page renders.

RPCs follow the same path. The function then runs its own checks (see [SQL authorization helpers](#36-sql-authorization-helpers)). Jury RPCs carry the juror session token instead of a JWT. The RPC checks the token hash in `juror_period_auth` and resolves the tenant from the period server-side.

## 3. Multi-tenancy and auth

### 3.1 Tenancy model

Each tenant is a row in `organizations`. A `memberships` row links a Supabase Auth user (via `profiles`) to an organization.

| Column | Meaning |
| --- | --- |
| `organization_id` | Tenant. NULL means a platform-wide super-admin row |
| `role` | `org_admin` or `super_admin` |
| `status` | `active`, `invited` (invite sent) or `requested` (join request pending) |
| `is_owner` | Owner flag. A partial unique index allows at most one owner per organization |
| `grace_ends_at` | End of the email-verification grace window for self-serve sign-ups |

Tenant data tables (`periods`, `projects`, `jurors`, framework and snapshot tables, scores, `entry_tokens`, `audit_logs`, …) carry `organization_id` directly or reach it through `period_id`. Every query is bound by RLS to the caller's tenant scope.

Super-admin status is granted only by editing `memberships` directly in SQL. No UI path exists. This friction is intentional.

### 3.2 Owner and regular admin

Within one organization's admin team:

| Capability | Owner | Regular admin |
| --- | --- | --- |
| Invite admins and cancel pending invites | Always | Only when the organization's `settings.admins_can_invite` is true |
| Remove other admins | Yes | No |
| Transfer ownership | Yes | No |
| Toggle "admins can invite" (`rpc_org_admin_set_admins_can_invite`) | Yes | No |
| All other admin actions | Yes | Yes |

- `_assert_can_invite(p_org_id)` enforces the invite rule. `_assert_tenant_owner(p_org_id)` enforces owner-only actions. Super-admins pass both.
- `rpc_org_admin_transfer_ownership` moves the owner flag in one transaction.
- The team UI is [useAdminTeam.js](../src/admin/features/settings/useAdminTeam.js).

### 3.3 Admin sign-in and gates

1. The user signs in with email and password or Google OAuth at `/login`. Which methods are enabled comes from `security_policy` and is read through [SecurityPolicyContext.jsx](../src/auth/shared/SecurityPolicyContext.jsx).
2. [AuthProvider.jsx](../src/auth/shared/AuthProvider.jsx) loads the user's memberships and organizations.
3. [AdminRouteLayout.jsx](../src/layouts/AdminRouteLayout.jsx) checks these gates in order:
   - **Profile incomplete** (first Google OAuth login) → `CompleteProfileForm`. Submitting it creates the organization (see 3.4).
   - **No membership but a pending join request** → [PendingReviewScreen.jsx](../src/auth/features/pending-review/PendingReviewScreen.jsx).
   - **Grace window expired and email unverified** → `GraceLockScreen` in `src/auth/features/grace-lock/`.
   - Otherwise the admin shell. An organization with NULL `organizations.setup_completed_at` is redirected to the setup wizard (super-admins excepted).
4. An unverified email shows a banner. The banner re-sends the token through the `email-verification-send` Edge Function. `email-verification-confirm` validates it from `/verify-email`.
5. Every later request carries the JWT. RLS and RPC checks derive the tenant from `auth.uid()`, never from a client-supplied organization id alone.

Admin auth is JWT-only ([ADR-0003](#adr-0003-jwt-based-admin-auth-with-legacy-v1-coexistence)).

### 3.4 Onboarding paths

#### Self-serve sign-up (new organization)

1. The user registers at `/register` (email and password) or finishes `CompleteProfileForm` after Google OAuth.
2. `AuthProvider` calls `rpc_admin_create_org_and_membership`. In one transaction it creates the `organizations` row and an active `org_admin` membership with `is_owner = true` and a `grace_ends_at` window.
3. A verification email is sent through `email-verification-send`. It is non-blocking.
4. During the grace window the admin can work. `_assert_tenant_admin(p_action)` blocks a fixed list of high-impact actions (invites, entry-token generation, jury notifications, report email, organization archive) once the window has closed with the email still unverified. The list is in [006b_rpcs_admin.sql](../sql/migrations/006b_rpcs_admin.sql). Invite-path users and super-admins are exempt. A daily `pg_cron` job (`cleanup-unverified-expired-accounts` in [009_audit.sql](../sql/migrations/009_audit.sql)) removes expired unverified accounts.

#### Join an existing organization

1. A signed-in user searches organizations (`rpc_public_search_organizations`) and calls `rpc_request_to_join_org`. This creates a membership with `status = 'requested'`.
2. The user sees `PendingReviewScreen` until an org admin approves (`rpc_admin_approve_join_request`) or rejects (`rpc_admin_reject_join_request`).

#### Admin invitation

1. An owner, or an admin with delegation, calls the `invite-org-admin` Edge Function with an email.
2. The function verifies the caller and checks invite permission. Then:
   - Email already a member of the organization → `409 already_member`.
   - Confirmed Auth user exists → `409 already_exists_in_auth`. That person signs in and requests to join instead.
   - Unconfirmed user exists → the function regenerates the invite link and re-sends it. The membership is `invited`.
   - New email → `generateLink` creates an unconfirmed Auth user. A branded email is sent through Resend. The membership is `invited`.
3. The invitee opens `/invite/accept` ([InviteAcceptScreen.jsx](../src/auth/features/invite/InviteAcceptScreen.jsx)), sets a password, and `rpc_accept_invite` promotes the caller's own `invited` memberships to `active`.
4. `rpc_org_admin_cancel_invite` deletes the `invited` membership. If the user has no other membership, it also deletes the `profiles` row and the `auth.users` row.

#### Organization applications (super-admin review)

The `org_applications` table and `rpc_admin_approve_application` / `rpc_admin_reject_application` remain for super-admin review in the Organizations page. RLS only allows authenticated inserts. Nothing in the current app or SQL inserts application rows, so this path is effectively dormant next to self-serve sign-up.

#### Setup wizard

[SetupWizardPage.jsx](../src/admin/features/setup-wizard/SetupWizardPage.jsx) walks a new organization through its first period, criteria, outcomes, projects and jurors. Its final step publishes the period and generates an entry token. Then `rpc_admin_mark_setup_complete` stamps `organizations.setup_completed_at`. The stamp is idempotent: a second call never overwrites it. Period count is intentionally not used as the signal, because deleting periods would re-trigger the wizard.

### 3.5 Juror access

Jurors have no Auth identity ([ADR-0004](#adr-0004-jury-entry-via-single-use-entry-token)).

1. **Entry token.** An admin generates a token for a published period (`rpc_admin_generate_entry_token`). Verification uses the SHA-256 hash in `entry_tokens.token_hash`; the plaintext is also kept in `token_plain` so admins can re-show the QR code. A period has one active token at a time: generating a new token revokes the period's earlier active tokens. The expiry comes from `security_policy.qrTtl`, which a super-admin sets in the security policy. A token can also be revoked (`rpc_admin_revoke_entry_token`). The juror opens `/eval?t=TOKEN`, and `rpc_jury_validate_entry_token` checks it.
2. **Identity.** The juror enters name, affiliation and an optional email. `rpc_jury_authenticate` reuses a `jurors` row only when organization, name and affiliation all match. Otherwise it creates a new row. It then creates the `juror_period_auth` row.
3. **PIN.** First-time jurors are shown an issued PIN (`pin-reveal`). Returning jurors enter it, and `rpc_jury_verify_pin` checks it. Repeated failures lock the juror. The attempt limit and cooldown come from `security_policy` (`maxPinAttempts`, `pinLockCooldown`); defaults are in the `security_policy` table definition in [002_tables.sql](../sql/migrations/002_tables.sql). Admins unlock or reset from the PIN Blocking page (`rpc_juror_unlock_pin`, `rpc_juror_reset_pin`). A locked juror can ask admins by email through `request-pin-reset`.
4. **Session.** A successful PIN check issues a session token. Its hash and expiry live in `juror_period_auth`. Every jury RPC validates the token server-side.

The client never supplies an organization id. Jury RPCs resolve the tenant server-side from the period (`periods.organization_id`), and later calls are bound to the `juror_period_auth` session.

### 3.6 SQL authorization helpers

| Helper | Defined in | Behavior |
| --- | --- | --- |
| `current_user_is_super_admin()` | `sql/migrations/003_helpers_and_triggers.sql` | True when the caller has a membership with NULL `organization_id`. Used in RLS |
| `current_user_admin_org_ids()` | `sql/migrations/003_helpers_and_triggers.sql` | Organization ids where the caller is an active `org_admin` |
| `_assert_super_admin()` | `sql/migrations/003_helpers_and_triggers.sql` | Raises `unauthorized` unless super-admin |
| `_assert_org_admin(p_org_id)` | `sql/migrations/006a_rpcs_admin.sql` | Raises `unauthorized` unless the caller has an active membership for `p_org_id` or `role = 'super_admin'` |
| `_assert_tenant_owner(p_org_id)` | `sql/migrations/006a_rpcs_admin.sql` | Owner of `p_org_id` or super-admin |
| `_assert_can_invite(p_org_id)` | `sql/migrations/006a_rpcs_admin.sql` | Owner, delegated admin, or super-admin |
| `_assert_tenant_admin(p_action)` | `sql/migrations/006b_rpcs_admin.sql` | Email-verification grace gate for high-impact actions only. It does not check tenant membership |
| `_assert_period_unlocked(p_period_id)` | `sql/migrations/003_helpers_and_triggers.sql` | Raises `period_locked` when the period is locked |

Rules:

- Each admin RPC checks the caller before doing work, either with one of these helpers or with an inline membership check that raises `unauthorized`. There is no single mandatory first statement.
- The code tests super-admin status two ways: `organization_id IS NULL` (RLS helpers) and `role = 'super_admin'` (`_assert_org_admin` and related helpers). Super-admin rows must satisfy both.

### 3.7 RLS pattern

Every RLS-enabled tenant table filters on the caller's active memberships with a super-admin bypass. The real `jurors_select` policy in [004_rls.sql](../sql/migrations/004_rls.sql):

```sql
CREATE POLICY "jurors_select" ON jurors FOR SELECT USING (
  organization_id IN (
    SELECT organization_id FROM memberships
    WHERE user_id = (SELECT auth.uid()) AND organization_id IS NOT NULL AND status = 'active'
  )
  OR current_user_is_super_admin()
);
```

- `npm run check:rls-tests` fails CI when an RLS-enabled table lacks a matching isolation test (`sql/tests/rls/<table>_isolation.sql`).
- Exceptions to tenant filtering are listed in [Security model](#43-rls-exceptions).
- Not covered: per-tenant billing, a formal tenant data-export or offboarding flow, and cross-tenant analytics joins. Super-admins see platform totals through the `platform-metrics` Edge Function only.

## 4. Security model

This section lists VERA's security guarantees with the mechanism that enforces each one and the check that pins it.

### 4.1 Threats in scope

| Threat | Defense |
| --- | --- |
| Tenant admin reads another tenant's data | RLS on every tenant table. A denied read returns zero rows. No audit row is written, by design, to avoid polling noise |
| Tenant admin sends another organization's id in a request | RLS and RPC checks resolve scope from `auth.uid()` memberships. A foreign id matches no membership |
| Juror reaches another tenant | Jury RPCs derive the tenant from the period server-side; the client sends no organization id |
| Juror impersonates another juror | Name + affiliation + PIN, with lockout after repeated failures (policy-driven) |
| Admin elevates to super-admin | Only direct SQL on `memberships` can grant it |
| Leaked entry token | Tokens expire and can be revoked. Generating a new token revokes the period's earlier active tokens. Close and revert to Draft also revoke them |
| Edge Function misuses the service role | User-facing functions verify the caller before any service-role query. Infrastructure-called functions rely on shared secrets (see [7.4](#74-database-webhooks)) |
| Tampering with audit history | Append-only policy, a hash chain over selected fields, scheduled verification of the platform chain, on-demand verification of tenant chains, optional external sink and signed chain roots (see [Audit system](#9-audit-system)) |
| Secrets in browser storage | Storage policy forbids them (see [section 8](#8-storage-policy)) |
| Request tampering in transit | TLS from Vercel and Supabase. JWTs are signed by Supabase Auth |

### 4.2 Threats out of scope

- DDoS at the Supabase or Vercel edge. The providers handle it.
- Insider threat at Supabase or Vercel.
- Physical access to a juror's unlocked device during a session.
- Phishing of admin credentials.
- A database admin who rewrites both rows and the hash chain. Signed external roots mitigate this only when the sink and `AUDIT_ROOT_SIGNING_SECRET` are configured.

### 4.3 RLS exceptions

These policies in [004_rls.sql](../sql/migrations/004_rls.sql) intentionally widen access. Review them first when auditing tenant isolation.

- `organizations_select_anon`: the anon role can read every row of `organizations`. The SELECT grant is table-level, so this covers every column, including `contact_email` and `settings`. The jury flow uses it to show the organization before sign-in.
- `periods_select_public_visible`: anyone reads periods with `is_locked = true`, for the jury flow.
- `projects_select_public_by_period`: anyone reads projects of locked periods.
- `period_criteria_select_public`, `period_outcomes_select_public`, `period_criterion_outcome_maps_select_public`: public read of the frozen rubric for the jury flow.
- `org_applications_select`: super-admins, or the applicant by matching JWT email.
- `audit_chain_known_breaks`: no client access at all. `service_role` has SELECT only.

Jury writes do not use table policies. They go through `SECURITY DEFINER` jury RPCs that validate the session token.

### 4.4 Audit integrity in brief

The full design is in [Audit system](#9-audit-system). The security-relevant properties:

- `audit_logs` has a `no_delete_audit_logs` policy (`FOR DELETE USING (false)`) and no UPDATE policy, so application roles cannot delete or edit rows.
- The `audit_logs_hash_chain` trigger (function `audit_logs_compute_hash` in [009_audit.sql](../sql/migrations/009_audit.sql)) chains each row's hash to the previous row of the same organization, ordered by `chain_seq`. The hashed fields are listed in that function.
- The hash covers only some columns, and losing the newest rows of a chain leaves no mismatch (see [9.3](#93-hash-chain)).
- The scheduled `audit-anomaly-sweep` verifies only the platform chain (rows with NULL `organization_id`) and writes `security.chain.broken` on a mismatch. Tenant chains are verified on demand with `rpc_admin_verify_audit_chain`.
- Direct database access can still alter rows. That is the residual risk named in 4.2.

### 4.5 Secrets

- The frontend bundles only public values: Supabase URLs and anon keys (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and the demo equivalents). The service-role key never appears in frontend code.
- The demo variables (VITE_DEMO_ prefix) carry demo admin credentials and the demo entry token. The demo project holds no real tenant data.
- Edge Function secrets (Resend key, webhook and cron secrets, sink credentials, signing secret) live in each project's Edge Function secrets. See [Environment variables](#13-environment-variables).
- There is no automated key rotation. Rotate a key in Vercel and in both Supabase projects in the same window. Rotating the JWT secret invalidates sessions.

### 4.6 Encryption

- **In transit:** TLS terminated by Vercel and Supabase. The application configures none itself.
- **At rest:** Supabase disk encryption. No application-level field encryption.
- PINs and juror session tokens are stored as hashes (`pin_hash`, `session_token_hash`). Exceptions: a newly issued PIN sits in plaintext in `juror_period_auth.pin_pending_reveal` until it is shown once, and `entry_tokens.token_plain` keeps the entry token so admins can re-show the QR code.

### 4.7 Personal data inventory

| Data | Where stored |
| --- | --- |
| Admin name, email | `auth.users`, `profiles` |
| Juror name, affiliation, optional email | `jurors` |
| Project team members, advisor | `projects` |
| IP address and user agent per audit row | `audit_logs` |
| Inbound email copies | `received_emails` (via `receive-email`) |

Most of these are tenant-scoped. Exceptions: `auth.users`, `profiles` and `received_emails` are platform-level; project team and advisor names of every locked period are publicly readable through `projects_select_public_by_period`; organization `contact_email` is readable by `anon` through `organizations_select_anon`. Super-admins can read all of them. VERA does not store national ID numbers, birth dates, addresses, phone numbers or grades. Retention and deletion rules are in [Data retention and privacy](#10-data-retention-and-privacy).

### 4.8 Compliance posture

- GDPR/KVKK: personal data is limited to the inventory above. Deleting an organization removes its tenant data. Audit rows keep actor names as a snapshot taken at write time.
- Data residency follows each Supabase project's region. VERA does not pin a region.
- SOC 2 and ISO 27001 are not pursued.

### 4.9 Verification

| Guarantee | Check |
| --- | --- |
| Tenant isolation | `npm run check:rls-tests`; pgTAP under `sql/tests/rls/`; [tenant-isolation.spec.ts](../e2e/security/tenant-isolation.spec.ts) |
| RPC contracts | `npm run check:rpc-tests` (every RPC has a test in `sql/tests/rpcs/`); `npm run check:db-types` |
| Edge Function contracts | `npm run check:edge-schema` (every function has `schema.ts`) |
| Admin auth | Tests in `src/auth/shared/__tests__/` |
| Juror entry and lockout | [entry-tokens.spec.ts](../e2e/admin/entry-tokens.spec.ts), [lock.spec.ts](../e2e/jury/lock.spec.ts), [expired-session.spec.ts](../e2e/jury/expired-session.spec.ts) |
| Audit chain | Scheduled sweep (platform chain only); `rpc_admin_verify_audit_chain` per organization, on demand |
| Storage policy, Edge Function authorization | Manual review. No automated check |

## 5. Period lifecycle

A period is one evaluation event: one semester's jury for a programme, or one competition round. It has a framework, criteria, projects, jurors, entry tokens and scores.

### 5.1 States

Three columns on `periods` hold the lifecycle: `is_locked`, `activated_at` and `closed_at`. There is no `status` column. The UI derives five states with `getPeriodState` in [periodHelpers.js](../src/admin/features/periods/components/periodHelpers.js):

```js
function getPeriodState(period, hasScores, readiness) {
  if (period.closed_at)              return "closed";
  if (period.is_locked && hasScores) return "live";
  if (period.is_locked)              return "published";
  return readiness?.ok ? "draft_ready" : "draft_incomplete";
}
```

| State | `is_locked` | `closed_at` | Structural edits | QR generation | Accepts scores |
| --- | --- | --- | --- | --- | --- |
| Draft · Incomplete | false | null | yes | no | no new entries (see 5.2) |
| Draft · Ready | false | null | yes | no | no new entries (see 5.2) |
| Published | true | null | no | yes | no scores yet |
| Live | true | null | no | yes | yes |
| Closed | true | set | no | no | no |

- Draft · Incomplete and Draft · Ready are not a transition. They are a computed attribute of Draft driven by the readiness check. Edits can flip between them without any admin action.
- `activated_at` is set on first publish and kept.

### 5.2 Transitions

| From | To | Trigger | Actor | Scores |
| --- | --- | --- | --- | --- |
| Draft | Published | `rpc_admin_publish_period` | Admin | — |
| Published | Live | First score row | System | — |
| Live | Closed | `rpc_admin_close_period` | Admin | Kept |
| Published | Draft | `rpc_admin_set_period_lock(_, false)` | Admin | None exist |
| Closed | Live | `rpc_admin_reopen_period_for_scoring` | Admin | Kept |
| Live or Closed | Draft | `rpc_admin_request_unlock`, then `rpc_super_admin_resolve_unlock` | Admin + super-admin | **Deleted** |

Behavior of each RPC:

- **Publish** sets `is_locked = true` and `activated_at`. The UI then generates a first entry token for immediate sharing. A second call returns `already_published: true` without side effects.
- **Close** sets `closed_at` and revokes active entry tokens. It is idempotent (`already_closed`). Once `closed_at` is set, score saves are rejected. An edit-mode grant does not lift that. To correct scores after Close, Reopen the period first.
- **Set lock to false** (revert a Published period) refuses an org admin with `cannot_unlock_period_has_scores` when scores exist. It clears `closed_at` and revokes active entry tokens.
- **What a revert to Draft does not do.** Both revert paths revoke entry tokens, so no new juror can enter. They do not end juror sessions that are already open, so those sessions can still save scores. Do not rely on Draft to stop scoring. Before a revert, ask every juror to stop. After it, check that no `score_sheets` row of the period has an `updated_at` later than the revert.
- **Super-admin exception.** A super-admin is not refused. For a super-admin, `rpc_admin_set_period_lock(_, false)` unlocks a scored period and keeps its scores. The Revert action on the Periods page makes this call when no unlock request is pending. Only the approved revert below deletes scores.
- **Reopen** clears `closed_at` and keeps `is_locked = true`. Score sheets are untouched.
- **Request unlock** needs a reason. The minimum length is checked in `rpc_admin_request_unlock`. The period row shows a "Revert requested" badge. The super-admin sees the request in Platform Governance with `score_count` from `rpc_admin_list_unlock_requests`. On approval, `rpc_super_admin_resolve_unlock` deletes the period's `score_sheets`, unlocks the period, clears `closed_at` and revokes tokens. On rejection the period stays as it is.
- `notify-unlock-request` emails super-admins on submission and the requester on resolution.

All admin transitions appear in the kebab menu of the period row on [PeriodsPage.jsx](../src/admin/features/periods/PeriodsPage.jsx). The wrappers are in [periods.js](../src/shared/api/admin/periods.js).

### 5.3 Lock semantics

`is_locked = true` freezes the period's structure. BEFORE triggers in [003_helpers_and_triggers.sql](../sql/migrations/003_helpers_and_triggers.sql) enforce it:

| Table | Blocked while locked | Trigger |
| --- | --- | --- |
| `projects` | INSERT, UPDATE, DELETE | `block_projects_on_locked_period` |
| `period_criteria`, `period_outcomes`, `period_criterion_outcome_maps` | INSERT, UPDATE, DELETE | `block_period_criteria_on_locked`, `block_period_outcomes_on_locked`, `block_pcom_on_locked` |
| `periods` | DELETE, and UPDATE of structural columns (name, season, description, dates, framework, organization) | `block_periods_on_locked_mutate` (super-admins bypass) |
| `jurors` | UPDATE, DELETE when the juror belongs to any locked period | `block_jurors_on_locked_period` |
| `score_sheets`, `score_sheet_items` | Direct DELETE once `activated_at` is set (super-admins bypass, for approved reverts) | `block_score_sheet_delete`, `block_score_sheet_item_delete` |

Still writable while locked:

- `juror_period_auth` (PIN, session and edit-mode state).
- Scores, through the jury RPCs.
- `entry_tokens` inserts.
- `jurors` inserts (jurors self-register through `rpc_jury_authenticate`).
- The lifecycle columns `is_locked`, `activated_at`, `snapshot_frozen_at` and `closed_at`.

The UI mirrors the lock with disabled inputs and a lock banner on the Criteria and Outcomes pages. In the normal UI flow only Publish sets the lock. `rpc_admin_set_period_lock` can also set or clear it directly and writes `period.lock` or `period.unlock`. Token generation does not lock: `rpc_admin_generate_entry_token` raises `period_not_published` on a Draft period, and the UI hides QR actions in Draft and Closed.

### 5.4 Readiness check

`rpc_admin_check_period_readiness(p_period_id)` in [006a_rpcs_admin.sql](../sql/migrations/006a_rpcs_admin.sql) returns `{ ok, issues: [{ check, msg, severity }], counts }`. Publish is blocked while any issue has `severity = 'required'`.

- Required checks cover a criteria set name, at least one criterion, criterion weights that total exactly 100, rubric bands on every criterion, and at least one project.
- Optional checks (framework and outcome mapping, pre-registered jurors, dates, project metadata) are informational.
- The function holds the exact check list.
- Readiness never blocks editing, only publishing.
- `snapshot_frozen_at` needs no admin action. The jury flow freezes the snapshot lazily on first load.
- Juror–project assignment does not exist. Every juror can score every project in the period.

### 5.5 Invariants

- In the normal flow Live never regresses to Published. For an org admin, the only way back to an editable state once scores exist is the super-admin-approved revert, which deletes scores. A super-admin can also unlock a scored period directly (see 5.2). That path keeps the scores.
- Published is a prerequisite for QR tokens.
- Closed has two exits: Reopen (keeps scores) and Revert to Draft (deletes scores, needs approval).
- Score sheets are accreditation evidence. After activation only an approved revert or deletion of the whole period removes them, and locked periods cannot be deleted by org admins.

### 5.6 Default period

There is no "current period" column. `pickDefaultPeriod` in [periodSelection.js](../src/shared/periodSelection.js) picks the default scope in this order: most recent Published/Live, then most recent Closed, then the first Draft. The jury flow uses the period granted by the entry token. It falls back to `pickDefaultPeriod` only when no granted period is found ([useJuryLoading.js](../src/jury/shared/useJuryLoading.js)).

## 6. Framework outcomes and scoring

### 6.1 Model

A **framework** is a named template of programme outcomes, criteria and criterion-to-outcome mappings, for example a MÜDEK or ABET programme or a competition rubric. A **period** selects one framework and keeps its own frozen copy of it.

| Template table | Per-period snapshot table | Holds |
| --- | --- | --- |
| `frameworks` | (referenced by `periods.framework_id`) | Name, `default_threshold` for attainment |
| `framework_outcomes` | `period_outcomes` | Outcome code, label, description, coverage type |
| `framework_criteria` | `period_criteria` | Label, `max_score`, `weight`, `rubric_bands` (JSONB) |
| `framework_criterion_outcome_maps` | `period_criterion_outcome_maps` | Criterion → outcome link with `coverage_type` (`direct` or `indirect`) and optional `weight` |

- `periods.criteria_name` labels the criteria set shown to jurors. The readiness check requires it.
- `rpc_period_freeze_snapshot(p_period_id, p_force)` in [006b_rpcs_admin.sql](../sql/migrations/006b_rpcs_admin.sql) copies the framework into the period tables and sets `snapshot_frozen_at`. With `p_force = false` it fills an unfrozen snapshot (first jury entry or period creation). With `p_force = true` it re-copies after a framework reassignment from the Outcomes page.
- Admins then edit the period copies (`rpc_admin_save_period_criteria`, `rpc_admin_upsert_period_criterion_outcome_map`, the period-outcome RPCs). Template edits never change a period that already has its own copy, so past reports stay reproducible.
- `rpc_admin_clone_framework` copies a framework within a tenant.

### 6.2 Criteria on the client

[criteriaHelpers.js](../src/shared/criteria/criteriaHelpers.js) normalizes any stored criterion shape into one view model (label, short label, color, max, rubric, outcome codes). The period's stored criteria are the operational source. Never hard-code criterion ids or max scores in components. Read them from the period.

### 6.3 Scores

- A **score sheet** (`score_sheets`) is one juror's evaluation of one project in one period. Its per-criterion values are in `score_sheet_items`.
- Jurors write only through `rpc_jury_upsert_score`. They finalize with `rpc_jury_finalize_submission`, which stamps `juror_period_auth.final_submitted_at`.
- After final submission a juror can edit again only when an admin enables edit mode (`rpc_juror_toggle_edit_mode`). A juror can ask for it with `request-score-edit`.
- Rankings and summaries come from server-side aggregation RPCs (see [Admin panel](#admin-panel)).
- Legacy column names `written` and `oral` appear as `design` and `delivery` in the UI through [fieldMapping.js](../src/shared/api/fieldMapping.js).

### 6.4 Outcome attainment

`computeOutcomeAttainment` in [analyticsDatasets.js](../src/admin/analytics/analyticsDatasets.js) computes attainment for the selected period. `getOutcomeAttainmentTrends` in [scores.js](../src/shared/api/admin/scores.js) computes it per period for the trend and period-comparison views. Both follow these steps:

1. For each outcome, collect every criterion mapped to it.
2. For each evaluation, compute the weighted mean of those criteria, each normalized to percent of its maximum. Contributors have equal weight while map weights are null.
3. The **attainment rate** is the share of evaluations, not projects, whose value is at or above a threshold. One evaluation is one juror's score sheet for one project.
4. An outcome is "Met" when the attainment rate reaches the threshold.

The two paths can give different numbers:

- `computeOutcomeAttainment` uses the threshold the page passes in, which is the framework's `default_threshold`, editable on the Outcomes page.
- `getOutcomeAttainmentTrends` uses a fixed threshold constant defined in that function.
- `getOutcomeAttainmentTrends` applies map weights when they are set. The selected-period view gives every contributor equal weight.

The views can therefore differ when `default_threshold` differs from that constant or when map weights are set.

[outcome-attainment.spec.ts](../e2e/admin/outcome-attainment.spec.ts) pins the numbers.

### 6.5 Demo frameworks

The demo seed ships several tenants with different frameworks (MÜDEK, ABET and competition rubrics) and varies criterion weights across periods. Every outcome code, mapping and weight is defined in `scripts/generate_demo_seed.js`. That generator is the only source. Never hand-edit or execute `sql/seeds/demo_seed.sql`.

## 7. Edge Functions, webhooks and email

### 7.1 Conventions

- One folder per function in `supabase/functions/`. Each has `index.ts`, a Zod `schema.ts` and `index.test.ts`. `npm run check:edge-schema` enforces the schema file.
- Every function answers `OPTIONS` with CORS headers, accepts POST only, and reads parameters from the JSON body.
- Shared helpers in `supabase/functions/_shared/`:
  - [admin-auth.ts](../supabase/functions/_shared/admin-auth.ts): `requireAdminCaller` verifies the bearer token with `auth.getUser(token)`, then checks org-admin or super-admin membership for the target organization.
  - [audit-log.ts](../supabase/functions/_shared/audit-log.ts): `writeEdgeAuditLog`. For audited actions, a failed audit write returns 500.
  - [super-admin-cc.ts](../supabase/functions/_shared/super-admin-cc.ts): `getSuperAdminEmails` and `shouldCcOn` (reads a CC flag from `security_policy`).
- Deploy every change to vera-prod and vera-demo in the same step, through the Supabase MCP. A function missing from one project fails silently there. The MCP bundler cannot resolve cross-directory imports such as `../_shared/super-admin-cc.ts`. When deploying through it, inline the helper into `index.ts`. The `_shared/` file stays canonical.

### 7.2 Caller authentication

Privileged work follows one pattern:

1. Read the bearer token from `Authorization`.
2. Verify it with `auth.getUser(token)`. This Auth-v1 call tolerates ES256-signed JWTs.
3. Check the caller's role and target organization in `memberships`, and return 403 when they do not qualify.
4. Use the service-role client only after step 3.

Never authenticate a caller by calling an RPC with the caller's own client (the caller.rpc() pattern). PostgREST can reject ES256 JWTs in some project configurations.

#### Kong JWT gate

Kong, the Supabase gateway, verifies JWTs before a function runs unless `verify_jwt = false`. Kong can reject valid ES256 tokens. Functions that hit this set `verify_jwt = false` in their own `config.toml` and keep the full check in code. Functions called by infrastructure (webhooks, cron, Resend) have no user JWT and also need verification off.

- Which functions disable it: see the `config.toml` in each function folder under `supabase/functions/`. A function without one uses the dashboard setting, which the repo cannot show.
- Diagnosis: `execution_time_ms ≈ 0` (or no execution log) on a 401 means Kong rejected the request before the function ran. A longer execution time means the function's own check refused it.
- When changing `verify_jwt`, update `config.toml` and the in-function checks together.

### 7.3 Function catalog

The folder list in `supabase/functions/` is authoritative. Payload shapes are in each function's `schema.ts`.

| Function | Called by | Purpose |
| --- | --- | --- |
| `admin-session-touch` | Admin app | Records admin session activity in `admin_user_sessions` |
| `platform-metrics` | Super-admin System Health drawer | Platform metrics. Caller must be super-admin |
| `log-export-event` | Admin export actions | Writes export audit rows with server-side IP and user agent |
| `invite-org-admin` | Admin team UI | Admin invitation (see [3.4](#admin-invitation)) |
| `email-verification-send` / `email-verification-confirm` | Sign-up, banner, `/verify-email` | Issue and confirm the custom email-verification token |
| `password-reset-email` | Forgot-password screen | Recovery link via the admin API plus branded email |
| `password-changed-notify` | After a password change | Notice to the user, with super-admin CC per policy |
| `send-juror-pin-email` | Jurors page after a PIN reset | Sends a juror's PIN and optional entry link |
| `send-entry-token-email` | Entry Control page | Sends the entry link with a QR code |
| `notify-juror` | Admin | Progress-aware reminder to one juror |
| `request-pin-reset` | Locked jury screen | Asks org admins to reset a juror's PIN |
| `request-score-edit` | Jury flow after final submission | Asks org admins for edit access. Validates the juror session token |
| `notify-unlock-request` | Unlock-request workflow | Emails on request submitted and resolved |
| `send-export-report` | Send Report dialog | Emails an XLSX, CSV or PDF attachment |
| `notify-maintenance` | Super-admin maintenance panel | Maintenance notice to all org admins |
| `on-auth-event` | Database webhook | Server-side login, logout and email-change audit |
| `audit-log-sink` | Database webhook | Forwards audit rows to an external sink |
| `audit-anomaly-sweep` | `pg_cron` (schedule in [009_audit.sql](../sql/migrations/009_audit.sql)) | Anomaly rules, platform-chain verification, sink retry, root signing |
| `auto-backup` | `pg_cron` (schedule in `platform_settings.backup_cron_expr`), or a super-admin | JSON backup per organization to the `backups` bucket |
| `receive-email` | Resend inbound webhook | Stores inbound mail in `received_emails` |

### 7.4 Database webhooks

Database webhooks are configured by hand in the Supabase dashboard (Database → Database Webhooks) in both projects. No migration can create them.

| Webhook source | Events | Function |
| --- | --- | --- |
| `auth.sessions` | INSERT, DELETE | `on-auth-event` (`auth.admin.login.success`, `admin.logout`) |
| `auth.users` | UPDATE | `on-auth-event` (`auth.admin.email.changed` when the email differs) |
| `public.audit_logs` | INSERT | `audit-log-sink` |

Setup and behavior:

- Each webhook sends the header `x-webhook-secret` with the value of the function's `WEBHOOK_HMAC_SECRET`. Generate it with `openssl rand -hex 32`.
- The function compares the header in constant time.
- `WEBHOOK_HMAC_SECRET` must be set in every project.
- Handlers always return HTTP 200, even on errors (`{ ok: false, ... }`). Supabase retries non-2xx responses, which would duplicate audit rows.
- `on-auth-event` resolves `organization_id` from `memberships`. Super-admins get NULL. It reads IP and user agent from the session record. The Audit Log page includes NULL-organization `auth`/`security` rows for super-admins (`includeNullOrg` in `applyAuditFilters`).
- `audit-log-sink` forwards each row as JSON to `AUDIT_SINK_WEBHOOK_URL` with `Authorization: Bearer` plus `AUDIT_SINK_API_KEY`. Without a URL it returns `{ ok: true, skipped: true }`.

Troubleshooting:

- "Invalid or missing X-Webhook-Secret" in the logs means the header and the secret differ.
- "Environment not configured" means `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is missing.
- `execution_time_ms ≈ 0` means Kong rejected the call: disable "Enforce JWT" for the function.

### 7.5 Scheduled functions

- `audit-anomaly-sweep` is called by the `pg_cron` job `audit-anomaly-sweep-hourly` in [009_audit.sql](../sql/migrations/009_audit.sql).
  - The job reads the vault entries `supabase_url` and `audit_sweep_secret` and sends `X-Cron-Secret`. The vault value must equal the function's `AUDIT_SWEEP_SECRET`. Otherwise the job runs and the call fails.
  - Each run evaluates anomaly rules over a recent window and writes `security.anomaly.detected` rows (`actor_type = 'system'`) with deduplication. The rule list and thresholds are in [index.ts](../supabase/functions/audit-anomaly-sweep/index.ts).
  - Each run also verifies the hash chain, re-sends unsynced rows to the sink when one is configured, and, when `AUDIT_ROOT_SIGNING_SECRET` is set, writes a `security.chain.root.signed` row with an HMAC-SHA256 signature of the chain head. See [Audit system](#9-audit-system).
- `auto-backup` accepts `X-Cron-Secret` matching `AUTO_BACKUP_SECRET`, or a super-admin bearer token. Its schedule is managed by `rpc_admin_set_backup_schedule`.

### 7.6 Email

All transactional email goes through Resend from Edge Functions.

- Environment: `RESEND_API_KEY` (required; without it nothing sends), `NOTIFICATION_FROM`, `NOTIFICATION_LOGO_URL` and `NOTIFICATION_APP_URL`. The optional variables fall back to defaults in each function.
- **Logos** come from the public Storage bucket `vera_logo` of the project the function runs in, never from the web app. [email-logo.ts](../supabase/functions/_shared/email-logo.ts) builds their URLs from `SUPABASE_URL` and holds the object names. `NOTIFICATION_LOGO_URL` overrides the header logo. The white logo is the centre image of QR codes, which `quickchart.io` fetches each time an email is opened. If that file is missing the QR code does not render, so both objects must stay in each project's bucket.
- **Super-admin CC flags** live in `security_policy.policy` and are read with `shouldCcOn`: `ccOnPinReset`, `ccOnScoreEdit`, `ccOnPasswordChanged` and `ccOnMaintenance`. `ccOnTenantApplication` is stored and editable but no function reads it. Defaults are in the `security_policy` table definition in [002_tables.sql](../sql/migrations/002_tables.sql).
- **Preview:** open [email-preview.html](../supabase/functions/_preview/email-preview.html) in a browser to see every template without a server. Add `?supabase=` and a project URL to the address to load the logos from that project's bucket.

## 8. Storage policy

This section defines what the browser may keep in `localStorage` and `sessionStorage`.

### 8.1 Principles

1. **The server is the source of truth.** Scores, sessions, memberships and access grants are validated server-side on every call. Browser storage only improves UX: resume after a phone lock, remember filters, keep the theme.
2. **No secrets.** Passwords, API keys and service-role keys never touch browser storage. Supabase Auth tokens are the only exception, and the SDK manages them.
3. **`localStorage` survives a browser restart.** Use it for theme, remembered login email, admin filter state and jury session resume.
4. **`sessionStorage` is per tab and dies with the tab.** Use it for guided-tour flags and one-time UI state.
5. **Dual-write for access gates.** Jury access grants and admin raw entry tokens go to both stores. Reads check `sessionStorage` first; `localStorage` survives tab close.
6. **Every key is declared in [keys.js](../src/shared/storage/keys.js).** No key strings elsewhere. That file is the key inventory.
7. **Access goes through the abstraction layers.** No raw `setItem` outside them.

### 8.2 Abstractions

| Module | Responsibility |
| --- | --- |
| [keys.js](../src/shared/storage/keys.js) | All key constants |
| [juryStorage.js](../src/shared/storage/juryStorage.js) | Jury access grant (dual-write), jury session, per-project comment drafts; `clearJurySession`, `clearJuryAccess` |
| [adminStorage.js](../src/shared/storage/adminStorage.js) | Admin raw tokens (dual-write) and active organization. Re-exports `readSection`/`writeSection` |
| [persist.js](../src/admin/utils/persist.js) | Versioned admin UI-state blob with named sections |
| [supabaseClient.js](../src/shared/lib/supabaseClient.js) | Auth storage adapter for the prod and demo clients |
| [ThemeProvider.jsx](../src/shared/theme/ThemeProvider.jsx) | Reads and writes the theme key directly |
| [SpotlightTour.jsx](../src/shared/ui/SpotlightTour.jsx) | Per-tab tour flag in `sessionStorage`. Component-level key outside `keys.js` |

### 8.3 Behaviors

- **Remember Me.** The auth adapter reads `ADMIN_REMEMBER_ME` on every SDK storage call. An explicit `"false"` routes auth state to `sessionStorage`, which survives OAuth redirects and reloads but not tab close. `"true"` or a missing value routes it to `localStorage`. On a change, the adapter writes the selected store before removing the other copy. Logout removes the SDK key from both stores.
- **Jury session in `localStorage`.** Jurors use phones. The session must survive screen lock and a killed browser so the juror can resume without the PIN. A stale token is harmless because the server rejects it.
- **Comment drafts.** `writeGroup` saves on blur and `visibilitychange`. A hard crash fires neither. So each keystroke also writes a per-project draft. `writeGroup` clears it once the value is persisted. On resume, the draft wins over the DB comment for projects not yet finalized. `clearJurySession` drops all drafts, and so does a `final_submitted` error.
- **Admin device id** gives audit rows a stable device fingerprint. **Active organization** keeps the tenant selection across reloads.

### 8.4 Never store

- Passwords or password hashes.
- Service-role keys or API secrets.
- Score data. Always fetch it fresh.
- Tenant membership details. They come from the JWT and server on every request.
- Personal data beyond what session resume needs (juror name and affiliation).
- Admin session tokens outside the Supabase SDK.

### 8.5 Adding a key

1. Add the constant to `keys.js` first.
2. Choose the store: `localStorage` for preferences that should survive restart, `sessionStorage` for per-tab transient state, dual-write for data needed immediately and across restarts.
3. Use the matching abstraction module.
4. Wrap access in try/catch. Safari private mode, a full quota or disabled storage can throw.
5. Do not cache data the server owns and that changes often.
6. Handle stale values (deleted period, revoked token) and tenant switches: storage is per origin, not per tenant.
7. Anything that affects access control or scoring must also be validated server-side.

### 8.6 Cleanup

- Jury logout or reset: `clearJurySession()` removes every jury key from both stores, including all comment drafts (`clearAllJuryDraftComments()`).
- Jury access revoke: `clearJuryAccess()` removes the grant from both stores.
- Admin logout: the auth adapter's `removeItem()` clears the SDK key from both stores.

## 9. Audit system

The audit system records every security-relevant action in one table, `audit_logs`. A row is written at the moment of the action and carries enough context to be read years later without the live data. The schema is in [sql/migrations/002_tables.sql](../sql/migrations/002_tables.sql); the chain, the verifier, the audit RPCs and the sweep schedule are in [sql/migrations/009_audit.sql](../sql/migrations/009_audit.sql).

### 9.1 What is logged and how it gets there

Every audit row comes from exactly one of these write paths.

| Path | Writer | Used for |
| --- | --- | --- |
| DB trigger | `trigger_audit_log()`, attached as `audit_log_trigger` (AFTER INSERT/UPDATE/DELETE) | Plain CRUD on tracked tables. No client code is needed. |
| `SECURITY DEFINER` RPC | The RPC itself, in the same transaction as the change | Semantic events with richer context: score submission, period lock, criteria save, PIN reset. |
| Edge Function (service role) | The function, after its main work succeeds | Email sends, auth events from Database Webhooks, exports, the anomaly sweep. |
| Blocking client write | `writeAuditLog()` in [src/shared/api/admin/audit.js](../src/shared/api/admin/audit.js), awaited, via `rpc_admin_write_audit_event` | Available for future client needs. The RPC checks membership and rejects `security.*` actions. |

Fire-and-forget audit calls (`writeAuditLog(...).catch(...)`) are banned. Two paths still do not wait for their audit write. The first is client exports and manual backups (see 9.2). The second is the login-failure path: `writeAuthFailureEvent()` in [src/auth/shared/AuthProvider.jsx](../src/auth/shared/AuthProvider.jsx) does not await `rpc_write_auth_failure_event`. Failing a login over an audit write would be worse than a missed row. The RPC itself is rate-limited per email address. Any new audit write on a user-facing critical path must use one of the blocking paths above.

The tracked tables are the tables that carry `audit_log_trigger` in [sql/migrations/003_helpers_and_triggers.sql](../sql/migrations/003_helpers_and_triggers.sql); that file is the list. Trigger actions are named `<table>.<operation>`, for example `periods.insert`. The `diff` column stores only the changed keys. Noisy timestamp keys are stripped, and an UPDATE that changes only noisy keys writes no row at all. `score_sheets` rows carry no diff, to limit volume. `score_sheet_items` has no trigger; `data.score.submitted` carries the per-criterion diff at finalize time.

Notable columns:

- `actor_name` is a snapshot of the display name at write time. Later renames do not change history.
- `actor_type` is `admin`, `juror`, `system` or `anonymous`.
- `user_id` references `profiles(id)` with `ON DELETE SET NULL`. Deleting an admin keeps the audit rows, and `actor_name` still says who acted.
- `organization_id` references `organizations(id)` with `ON DELETE CASCADE`. Deleting a tenant deletes its audit rows.
- `ip_address` and `user_agent` are filled server-side from request headers on every path, including triggers (see 9.6).
- `correlation_id` groups rows from one operation. `rpc_jury_finalize_submission` stamps one value on `evaluation.complete`, every `data.score.submitted` row, and `juror.edit_mode_closed_on_resubmit`.
- `chain_seq` is a `BIGSERIAL` insertion counter; the hash chain uses it instead of `created_at`.
- `synced_to_ext` and `synced_to_ext_at` track delivery to the external sink.

Rows are append-only for application code. RLS on `audit_logs` allows `SELECT` and has a `no_delete_audit_logs` policy; there is no update path. Two things still remove rows: the organization cascade above, and the demo seed, which truncates the table on `vera-demo` ([§15.1](#151-demo-environment)).

### 9.2 Event catalog and messages

The code is the event catalog. Action strings are dotted (`noun.verb`), and each row also carries a `category` (`auth`, `access`, `data`, `config`, `security`) and a `severity`. The enum values are in [sql/migrations/002_tables.sql](../sql/migrations/002_tables.sql).

- **Who emits an action:** search the action string in `sql/migrations/` and `supabase/functions/`.
- **How it reads on screen:** `EVENT_META` in [auditEvents.js](../src/admin/utils/auditEvents.js) includes [access events](../src/admin/utils/auditAccessEvents.js). It holds the label and optional sentence template for every known action, including legacy aliases kept for old rows.
- **Unknown actions:** the page falls back to `<Table> created|updated|deleted` from the action string. Prefix matchers for `export.*` and `notification.*` run first.

Each Audit Log row renders as two lines. The sentence line is `{actor} {verb} {resource}` from `formatSentence()`. The meta line starts with the raw action code and adds context from `formatEventMeta()`. `formatDiffChips()` shows changed fields, and `groupBulkEvents()` collapses bursts from one actor into a single item.

Two families have fixed contracts:

- **Exports.** Every client export and every manual backup calls the `log-export-event` Edge Function through `logExportInitiated` before the file is built. The call sites do not wait for that call. If the audit write fails, the page logs a console warning and the export or backup still completes.
- **Email.** Every email-sending Edge Function writes an audit row. The `notification.*` rows carry the recipients, the send result and any error in `details`; auth and request emails use their own `auth.*`, `security.*` or `data.*` action.

### 9.3 Hash chain

The hash chain makes some silent edits and deletions detectable. The `BEFORE INSERT` trigger `audit_logs_hash_chain` runs `audit_logs_compute_hash()`:

```text
row_hash = sha256( id || action || coalesce(organization_id, '') || created_at || previous row_hash )
```

- There is one chain per organization. Rows with a `NULL` organization (platform events) form their own chain.
- The previous row is the latest row of the same chain by `chain_seq`. The first row uses the literal `GENESIS`.
- A per-organization advisory lock serializes concurrent inserts, so two writers cannot read the same predecessor.
- The hash covers only the inputs above. A change to `details`, `actor_name`, `ip_address` or `diff` alone does not break the chain.
- A changed `id`, `action`, `organization_id` or `created_at` breaks the chain. So does a deleted or reordered row with later rows after it.
- Deleting the newest rows of a chain leaves the remaining rows consistent, so the verifier reports nothing. Finding that loss needs a comparison with an earlier independent copy, such as the external sink or a signed root (9.5).

Verification walks a chain in `chain_seq` order and recomputes each hash. `rpc_admin_verify_audit_chain(p_org_id)` checks one organization and is exposed to admins in the UI. `_audit_verify_chain_internal(p_org_id)` is the service-role helper the sweep uses. The scheduled sweep checks only the platform chain (9.4). After an incident in a tenant, run `rpc_admin_verify_audit_chain` for that organization by hand. Investigated historical breaks are recorded in `audit_chain_known_breaks` by [sql/migrations/010_audit_known_breaks.sql](../sql/migrations/010_audit_known_breaks.sql). The verifier ignores a known break only while its stored and recomputed hashes still match the recorded pair.

### 9.4 Anomaly sweep

The `audit-anomaly-sweep` Edge Function is the authoritative anomaly writer. The pg_cron job `audit-anomaly-sweep-hourly`, scheduled in [sql/migrations/009_audit.sql](../sql/migrations/009_audit.sql), calls it with an `X-Cron-Secret` header that must match the `AUDIT_SWEEP_SECRET` function secret. The code is [supabase/functions/audit-anomaly-sweep/index.ts](../supabase/functions/audit-anomaly-sweep/index.ts); the rule names, windows and thresholds live there.

Each run makes these passes:

1. **Anomaly rules.** It reads recent `audit_logs` rows and applies count rules per organization or per IP: one IP across several organizations, PIN lockout floods, admin login-failure bursts, a rule for organization suspension, entry-token revocation bursts and export bursts. Each hit writes `security.anomaly.detected` (severity `high`, actor `system`). A hit already written within the dedup window is skipped. Do not rely on the sweep to flag an organization being archived. Track archiving through the `organization.status_changed` audit rows directly.
2. **Chain check.** It calls `_audit_verify_chain_internal(NULL)`. This checks only the organization-less chain; tenant chains are checked on demand through `rpc_admin_verify_audit_chain`. A break writes `security.chain.broken` (severity `critical`). The same set of breaks, identified by a fingerprint, is reported at most once per dedup period. If the check itself errors, the sweep reports the chain as not OK.
3. **Sink drain.** If `AUDIT_SINK_WEBHOOK_URL` is set, it re-sends unsynced rows older than a short grace period to the sink and sets `synced_to_ext` on success.
4. **Root anchoring** (9.5).

The Audit Log page also runs `detectAnomalies()` from [auditGrouping.js](../src/admin/utils/auditGrouping.js) over the loaded rows. It shows a banner only and writes nothing.

### 9.5 External sink and root anchoring

The external sink keeps an off-database copy of the trail. A Database Webhook on `audit_logs` INSERT calls the `audit-log-sink` Edge Function, which posts the row to `AUDIT_SINK_WEBHOOK_URL` with `AUDIT_SINK_API_KEY` as a bearer token and marks it synced. Rows that fail stay unsynced and are retried by the sweep's drain pass. Webhook signing is described in [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email).

Root anchoring lets an auditor detect a rewritten chain. When `AUDIT_ROOT_SIGNING_SECRET` is set, each sweep takes the row with the highest `chain_seq` and writes `security.chain.root.signed` with:

- `details.chain_seq`, `details.row_hash`, `details.signed_at`;
- `details.signature` = HMAC-SHA256 over `id|chain_seq|row_hash|signed_at` with the secret;
- `details.message_format`, so a verifier can rebuild the message.

The sink forwards this row like any other. A database administrator who rewrites the anchored rows cannot also forge the off-site signed roots without the secret. The anchor is the single newest row of the whole table, so it pins whichever chain wrote last; a tenant chain is anchored only when its row happens to be the newest. To check a root:

1. Recompute the HMAC from the fields in `details.message_format` and compare it with `details.signature`. The `id` in that message is the event's `resource_id`, the anchored row.
2. A valid signature proves only that the root itself is genuine. It does not show that the database still matches it. Read the anchored row by that id and compare its `chain_seq` and `row_hash` with the values in the off-site copy of the root.
3. Then verify the chain that holds that row (9.3). A mismatch in step 2 or a break in step 3 means the anchored part of the chain changed.

### 9.6 Client IP extraction

Client IPs come from `X-Forwarded-For` with a configurable count of trusted proxy hops, so spoofed entries can be rejected. SQL uses `_audit_extract_client_ip` in [sql/migrations/003_helpers_and_triggers.sql](../sql/migrations/003_helpers_and_triggers.sql); Edge Functions use `extractClientIp` in [supabase/functions/_shared/audit-log.ts](../supabase/functions/_shared/audit-log.ts). Set both in every deployment:

- SQL: `ALTER DATABASE postgres SET app.audit_proxy_depth = '1';`
- Edge: function secret `AUDIT_TRUSTED_PROXY_DEPTH=1`

When unset, both fall back to trusting the first `X-Forwarded-For` entry.

### 9.7 How to read the trail

The Audit Log page ([src/admin/features/audit/AuditLogPage.jsx](../src/admin/features/audit/AuditLogPage.jsx)) lists rows with filters for actor, action and date range, and a drawer with the full `details`. For investigations, query `audit_logs` by `action`, then narrow by `actor_type`, `resource_id` or a `details` key. Useful patterns:

- **A juror's submission:** find `evaluation.complete` for the juror and period, then select every row with the same `correlation_id`.
- **Admin data edits:** trigger rows (`jurors.*`, `projects.*`, `periods.*`) carry `diff.before` and `diff.after`.
- **Unsynced rows:** `synced_to_ext = false` on rows older than the drain grace period means sink delivery is failing.
- **Last anchored root:** the newest `security.chain.root.signed` row.

Forensic checks for any recent row: `actor_name` is set, `actor_type` is `admin` for user-initiated actions, `ip_address` and `user_agent` are set, and `diff` holds only changed keys. After an audit-related change, perform the action and confirm the expected row appears. `npm run check:audit-rpc-tests` requires a pgTAP test for every RPC that writes an audit row.

### 9.8 Not logged by design

| Gap | Reason |
| --- | --- |
| Score cell edits (`score_sheet_items`) | One row per blur would flood the log. `data.score.submitted` carries the per-criterion diff at finalize. |
| Permission denials and cross-tenant reads | RLS denies them in SQL with no event; logging them would add polling noise. |
| Admin session expiry | Supabase Auth emits no expiry event. |
| Page navigation, filters, sorting | UI state, not state changes. |
| Schema migrations | Tracked in git. A manual `apply_migration` can leave a paper trail through `rpc_admin_log_migration` (`system.migration_applied`). |

Rows written before the actor columns existed have `NULL` actor fields; the UI shows "(unknown)".

## 10. Data retention and privacy

This section lists the personal data VERA stores, how long it is kept, and what can be removed. It supports GDPR and KVKK reviews and tenant onboarding. The protections around this data are in [Security model](#4-security-model).

### 10.1 Personal data inventory

The schema in [sql/migrations/002_tables.sql](../sql/migrations/002_tables.sql) is the full inventory. The tables that hold personal data are:

| Table | Personal data | Purpose |
| --- | --- | --- |
| `auth.users` (Supabase Auth) | Email, password hash, OAuth identity, sign-in timestamps | Admin sign-in, reset, invitation |
| `profiles` | Display name, avatar URL, email verification time | Attribution, UI |
| `memberships` | User to organization link, role, status | Tenant access |
| `jurors` | Name, affiliation, optional email, notes | Jury identity, reminders, conflict-of-interest checks |
| `juror_period_auth` | PIN hash, session token hash, lockout state; a pending PIN in plain text until the juror has seen it | Juror re-authentication |
| `entry_tokens` | Token hash and a plain copy for re-display to admins | Jury entry |
| `projects` | Title, team member names, advisor name and affiliation | Evaluation |
| `audit_logs` | Actor name snapshot, IP address, user agent, `details` and `diff` that can copy any field above | Forensics, anomaly detection |

VERA does not store national ID numbers, dates of birth, home addresses, phone numbers, grades or transcripts, payment data, health data, photos or biometrics.

### 10.2 Retention rules

- **Audit logs** are kept for the life of the tenant. Application code cannot delete them (9.1). Deleting an organization cascades to its audit rows. The trail is kept as accreditation evidence, for anomaly history, and because removing a row from the middle of a chain breaks the hash chain (9.3).
- **Tenant data** (periods, projects, jurors, scores) is kept for the life of the tenant relationship. There is no automatic expiry.
- **Unverified admin accounts** are targeted by the pg_cron job `cleanup-unverified-expired-accounts` once their membership grace period ends without email verification. `_cleanup_unverified_expired_accounts()` in [sql/migrations/009_audit.sql](../sql/migrations/009_audit.sql) writes `auth.account.deleted_unverified` and then deletes the `auth.users` row. See 10.3 for a schema conflict with that delete.
- **Application backups** get an `expires_at` from `rpc_backup_register` in [sql/migrations/008_platform.sql](../sql/migrations/008_platform.sql). Snapshot backups never expire. No job deletes expired files; any deletion is a Storage lifecycle rule set outside the repo, or a manual delete.
- **Supabase platform backups** follow the Supabase plan and are outside VERA's control.
- **GitHub Actions `pg_dump` artifacts** expire per `retention-days` in [.github/workflows/db-backup.yml](../.github/workflows/db-backup.yml).
- **Demo data** is synthetic and re-seeded regularly ([§15.1](#151-demo-environment)). No real personal data lives in `vera-demo`.

The [backup drawer](../src/admin/shared/ManageBackupsDrawer.jsx) tracks an advisory budget for the selected tenant. Before jury day, check database size per project and shared Storage, egress, Edge and Realtime usage in Supabase, including demo usage where applicable. Confirm project availability and a recoverable backup. Review expired files separately and preserve permanent snapshots and audit evidence.

### 10.3 Right to be forgotten

Support for erasure requests is partial and manual.

What works:

- **Deleting a tenant.** Deleting the organization cascades to all tenant-scoped tables, including its audit rows.
- **Deleting a profile.** `memberships` rows cascade, and `audit_logs.user_id` is set to `NULL`.

Limits:

- Deleting an admin account end to end is not a verified flow. `profiles.id` references `auth.users(id)` with no `ON DELETE` action in [sql/migrations/002_tables.sql](../sql/migrations/002_tables.sql), so deleting an `auth.users` row that still has a profile should fail. The cleanup job above deletes `auth.users` directly and its comment assumes a cascade. Test any account deletion on a disposable database first.
- Audit rows can still name the person in `actor_name`, `details`, `diff` and `ip_address`. Redacting those columns does not break the hash chain (9.3). Deleting whole rows from the middle of a chain does.

Procedure for a request that touches historical audit rows:

1. Record the request and the decision in the issue tracker.
2. Redact the personal fields in place rather than deleting rows, so the chain stays verifiable.
3. If rows must be deleted, record their ids. From then on, `rpc_admin_verify_audit_chain` reports a break for that organization, unless only the newest rows were deleted. The scheduled sweep does not check tenant chains, so it raises no `security.chain.broken` for this.
4. Tell the compliance contact what was changed.

### 10.4 Tenant data export

A tenant can receive the data VERA holds about it through these paths:

- **Application backup** (per-tenant JSON, [§15.2](#152-backup-and-recovery)). It holds the tenant's periods, projects, jurors and scores, plus only its most recent audit rows. The format is VERA-specific, not a standard portability format.
- **Rankings, heatmap and analytics exports.** Per period, from the admin UI.
- **Audit log export.** From the Audit Log page; it is itself audited as `export.audit`.
- **Full audit history.** SQL query by a super-admin.

### 10.5 Browser storage

VERA uses browser storage only for:

- user preferences such as theme, filters and sort order (localStorage);
- per-tab UI flags such as the guided tour (sessionStorage);
- jury access grants, written to both stores so a session survives a tab reload;
- the Supabase Auth session, managed by the SDK.

All keys go through [src/shared/storage/keys.js](../src/shared/storage/keys.js). There are no tracking, analytics or advertising cookies.

### 10.6 Residency and sub-processors

All tenants share one Supabase project per environment, so data lives in that project's region. Region is chosen when the project is created; there is no per-tenant region and no cross-region replication.

| Sub-processor | Purpose | Data exposed |
| --- | --- | --- |
| Supabase | Database, Auth, Edge Functions, Storage | All application data |
| Vercel | Frontend hosting | Request metadata only |
| Google (when OAuth is used) | Federated sign-in | Email and Google subject |
| Resend | Transactional email (`RESEND_API_KEY`) | Recipient addresses and email content |
| External audit sink (`AUDIT_SINK_WEBHOOK_URL`) | Off-site audit copy | Full audit rows |
| Cloudflare Turnstile (when enabled) | Bot check on the admin login form | Browser signals |
| GitHub Actions | Scheduled `pg_dump` artifact | Full `public` schema dump |

### 10.7 Compliance posture

| Standard | Status |
| --- | --- |
| GDPR, KVKK | Partial: erasure is manual (10.3). |
| FERPA (US) | Not formally evaluated. The tenant admin controls data under the institution's policy. |
| SOC 2, ISO 27001 | Not pursued. |

A tenant in a regulated environment must check these gaps against its own requirements before onboarding.

## 11. Testing

VERA is tested in seven layers: Vitest (unit, component, hook), pgTAP (SQL), Deno (Edge Functions), Playwright (E2E, accessibility, visual, performance), static checks (CI gates) and a manual smoke checklist.
Each layer owns the properties that only it can prove.
A property is tested at the lowest layer that can prove it.
Tests are not optional: a feature merges with the matching tier of tests, and a red CI gate blocks the merge.

### 11.1 Properties that drive the design

Four properties must never break, and they decide where tests live.

- Tenant isolation: a user of tenant A cannot read, write or infer data of tenant B. It lives in RLS policies and is proven in pgTAP (`sql/tests/rls/`).
- Score arithmetic: weighted scores, rankings and outcome attainment must be correct. SQL math is proven in pgTAP, JS helpers in Vitest.
- Period lock: after a period is locked, no path can change its scores. It is proven in pgTAP, with the two enforcement layers tested separately (see [Period lock: two layers](#period-lock-two-layers)).
- Jury-day reliability: autosave, group navigation and reconnect must not lose data. Hook state is tested in Vitest, the full flow in Playwright.

Most of these risks sit in PostgreSQL, not in JavaScript.
A Vitest test cannot prove tenant isolation, because the Supabase client is mocked.
Only a test that runs SQL with a tenant-scoped JWT can.

### 11.2 Test layers

| Layer | Tool | Location | Owns | Must not |
| --- | --- | --- | --- | --- |
| Unit, component, hook | Vitest + jsdom | `src/**/__tests__/` | Pure logic, hook state machines, conditional rendering | Reach the network or a real database |
| SQL contract | pgTAP | `sql/tests/` | RLS isolation, RPC contracts, triggers, constraints | Test UI or network behavior |
| Edge Function | Deno test | `supabase/functions/<fn>/index.test.ts` | Auth gate, response shape, service-role writes | Call real Supabase |
| E2E | Playwright | `e2e/` | Journeys that span auth, RPC, UI and Realtime | Be the place where RLS bugs are found |
| Accessibility, visual | Playwright (+ axe) | `e2e/a11y/`, `e2e/visual/` | WCAG blockers, layout regressions | Replace component review |
| Performance | Playwright | `e2e/perf/` | Concurrent-juror load | Run on every push |
| Static gates | Node scripts | `scripts/check-*` | Drift between code, schema, types and tests | Test behavior |
| Smoke checklist | Manual | [Smoke checklist](#1111-smoke-checklist-before-a-jury-day) | The real production environment | Replace CI |

There is no integration layer (Vitest against a real Postgres).
Its jobs go elsewhere:

- RPC wire shape and RLS behavior against a real database go to pgTAP.
- A hook that composes several RPCs goes to an E2E spec with real database assertions.
- Frontend and backend drift goes to `npm run check:db-types`.

Rules that apply to every layer:

1. Every test guards a real risk: a wrong score, ranking or attainment, a tenant leak, a period-lock bypass, an unauthorized score change, a missing audit row, a wrong export, a demo/prod mix-up or migration drift.
2. A test that mocks X and asserts X is a bug. Render-only smoke tests and `toHaveBeenCalledTimes` as the only assertion are not accepted.
3. Do not test third-party behavior (icon rendering, router internals, chart SVG output, spreadsheet cell encoding), generated files (`src/types/db.generated.ts`) or CSS class names.
4. Do not add a test only to raise coverage. Delete a test that fails only because an internal helper changed without a behavior change.
5. Do not add a new test tool without a written reason why Vitest, Playwright, pgTAP, Deno test or axe cannot do the job.
6. `.skip()` decays. See [Skip policy](#117-skip-policy-and-baseline).

### 11.3 Commands

```bash
npm test                          # Vitest, watch mode
npm test -- --run                 # single CI-style run
npm run test:coverage             # single run with coverage report
npm run test:report               # run with the Allure reporter
npm run e2e                       # Playwright, default projects
npm run e2e -- --project=admin    # one project
npm run e2e -- --headed --workers=1 --grep "Login"
npm run e2e:report                # open the HTML report of the last run
npm run test:edge                 # Deno tests for Edge Functions
npm run check:rls-tests           # one static gate; all check:* scripts are in package.json
```

pgTAP runs through `pg_prove`; see [pgTAP](#115-pgtap-sql-tests).
Before finishing a change, run the relevant gates, the tests and `npm run build`, and check the affected pages in the running app.

### 11.4 Unit, component and hook tests

Vitest runs in jsdom with `src/test/setup.js`.
Tests live next to the code they cover, in `src/<area>/__tests__/`.
One subject per file: a hook, a component or a helper each get their own file.
Files are named `<subject>.test.{js,jsx,ts,tsx}`.
Playwright, `supabase/functions/` and `sql/tests/` are excluded from Vitest.

#### qaTest and the QA catalog

Use `qaTest()` from `src/test/qaTest.js` instead of a bare `it()`.
Every `qaTest` ID is registered in `src/test/qa-catalog.json`, the single source of truth for tracked tests.
Add the ID to the catalog first, then write the test.
The catalog entry supplies the module, area, story, severity and description that the Allure report shows.

```js
import { qaTest } from "@/test/qaTest";

qaTest("admin.unit.criteria.weight-validation", () => {
  // assertions here
});
```

#### Mocking rules

1. Mock at the boundary, never inside the unit under test. For UI the boundary is `src/shared/api/`. For hooks it is the API module the hook imports.
2. Every test that imports from `src/shared/api/` mocks the Supabase client at module scope. The relative path depends on the test file location.

   ```js
   vi.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
   ```

   Without the mock, the test fails with `supabase.rpc is not a function`. A unit test that reaches a real Supabase URL has a missing or wrong mock.
3. Never mock `src/shared/api/fieldMapping.js`. Its job is the UI to DB translation, so a mock proves nothing. Test it directly with sample inputs and a round trip.
4. Never mock `react`, `react-router-dom` or another framework global.
5. Use `vi.useFakeTimers()` or `await waitFor(...)` for time. Do not use sleeps.
6. Build fixtures with the factories in `src/test/factories/` (`buildProject`, `buildJuror`, `buildPeriod`, `buildOrg`, `buildScore`, `buildUser`). Write inline literals only for the one or two fields under test.
7. Declare mocks in each test file. Shared mocks are factories that the test calls, not auto-applied side effects.

#### What to test and how

| Target | How |
| --- | --- |
| Pure functions (formatters, validators, score helpers) | Call directly and assert. |
| Hooks | `renderHook` from `@testing-library/react`, with the API mocked. |
| Components | `render` and `screen.getByRole`, under a mocked context. |
| API wrappers in `src/shared/api/admin/*` | Mock the Supabase client. Assert the RPC name and the argument names. |
| Field mapping | Direct call. Assert the round trip, including `design` to `written` and `delivery` to `oral`. |

Component and hook tests cover these bugs, which no other layer finds cheaply:

- A hook state machine that dedups or orders writes wrongly, such as `lastWrittenRef` in `src/jury/shared/useJuryState.js`.
- A locked period that still renders an enabled score input.
- Field-mapping edges and JS-side rounding drift in score helpers.
- Validation, regex and parser errors (CSV import, ID format).

Anything beyond `supabase.rpc()` belongs in pgTAP or E2E.

#### Page tests: do not mock the page's own hook

A page test (`*Page.test.jsx`) must not mock the page's own orchestration hook (`use<X>`).
That hook is what the test exercises, and mocking it makes a closed-loop test.
Mock the API instead: `@/shared/api` or `@/shared/lib/supabaseClient` for network calls, and `@/admin/shared/usePageRealtime` for Realtime (E2E tests Realtime separately).

```js
// Wrong: the hook never runs.
vi.mock("../useManageJurors", () => ({ useManageJurors: () => ({ jurors: [] /* ... */ }) }));

// Right: the hook runs for real, the boundary is controlled.
vi.mock("@/shared/api", () => ({
  listJurorsSummary: vi.fn().mockResolvedValue([]),
  getScores: vi.fn().mockResolvedValue([]),
}));
```

A hook mock is justified only when the mocked module is at a real boundary (API, network, time, third party) or is a sibling dependency, not the page's own orchestration.
Examples that are justified: a responsive-mode utility (jsdom needs a fixed viewport), a single-purpose export hook, a pure state-machine hook such as `useSetupWizard` when the test covers only step rendering, and a child hook of the unit under test such as `useAdminRealtime` in `useAdminData.test.js`.
After adding a page test, run `grep -rn 'vi\.mock("\.\./use' src/`.
Every hit must be a justified case of the kind above.
Run the grep again after extracting a hook from a page, because that is when new tautologies appear.

#### Coverage thresholds

Thresholds are set in `vite.config.js` under `test.coverage.thresholds`, globally and for `src/shared/hooks/**`, `src/shared/storage/**` and `src/shared/lib/**`.
CI enforces them with `npx vitest run --coverage`, and fails when any metric drops below its threshold.
Thresholds only ratchet up. Never lower one.

### 11.5 pgTAP (SQL tests)

The suite in [sql/tests/](../sql/tests/) runs against an ephemeral Postgres built only from the snapshot migrations `001` to `010`.
It is the only place where RLS, triggers, constraints and RPC contracts run with real Postgres semantics.
The runner and pitfalls are in [sql/tests/RUNNING.md](../sql/tests/RUNNING.md).
CI applies the migrations, loads `sql/tests/_helpers.sql` and runs `pg_prove` over `constraints/`, `triggers/`, `rls/`, `rpcs/jury/`, `rpcs/admin/` and `rpcs/contracts/`.
A failing pgTAP test blocks merge.
Tests that need `pg_cron` or `pg_net` skip when the extension is absent.

#### Layout

| Directory | Content |
| --- | --- |
| `sql/tests/_helpers.sql` | Shared fixtures in the `pgtap_test` schema. Idempotent, installed once per database. |
| `sql/tests/rls/` | One `<table>_isolation.sql` per RLS-enabled table. `public_select.sql` lists what `anon` can read. |
| `sql/tests/rpcs/contracts/` | One `<rpc>.sql` per `public.rpc_*` function, named without the `rpc_` prefix (`rpc_admin_publish_period` is `admin_publish_period.sql`). Pins signature, return type, auth gate and error-code envelope. |
| `sql/tests/rpcs/admin/`, `rpcs/jury/` | Behavior tests: rows updated, tokens revoked, audit rows written, idempotency on a second call. |
| `sql/tests/triggers/` | One behavior test per trigger (audit chain, period lock, `updated_at`, grace-period clear). |
| `sql/tests/constraints/` | NOT NULL, UNIQUE, CHECK and FK cascade assertions. |
| `sql/tests/migrations/` | Migration idempotency. |
| `_pending/` (under any test root) | Quarantine for broken or unfinished tests. The gates ignore it, so quarantined work never satisfies a gate. |

#### Rules

1. Every `public.rpc_*` has a contract test. A new RPC without one fails `npm run check:rpc-tests`.
2. Every RLS-enabled table has a cross-tenant CRUD test named `<table>_isolation.sql`. A table without one fails `npm run check:rls-tests`.
3. Every trigger has a behavior test.
4. Every RPC that writes an audit row has a test that references `audit_logs`. This is checked by `npm run check:audit-rpc-tests`. See [Audit system](#9-audit-system).
5. A test file starts with `BEGIN;`, `SET LOCAL search_path = tap, public, extensions;` and `SELECT plan(N);`. It ends with `finish()` and `ROLLBACK;`. Without `ROLLBACK`, the next run sees leftover state.
6. Use `$$` bodies and lowercase hex UUIDs.
7. Switch identity with `pgtap_test.become_a()`, `become_b()`, `become_super()` and `become_reset()`. They set `request.jwt.claims` and `SET LOCAL role authenticated`, so RLS and `auth.uid()` gates behave like real traffic. Never run `SET LOCAL role` by hand, except `SET LOCAL role anon` after `become_reset()`.
8. Cast the description argument: `is(x, y, 'desc'::text)`. Without the cast, pgTAP's polymorphic overload does not resolve for subquery arguments.
9. Seed data before switching role. `authenticated` cannot insert into `auth.users`, `profiles` or `memberships`. `SET LOCAL role` stays active until `RESET role`.
10. To test writes under a locked period, seed first, then set `periods.is_locked = true` with a direct `UPDATE`. Triggers block writes to `projects`, `score_sheets` and `score_sheet_items` once a period is locked.
11. Prefix seeded ids and text with `pgtap-` or `pgtap_` so test rows are obvious.
12. Compare precisely: `cmp_ok` for counts, `set_eq` for unordered sets, `results_eq` for ordered results.
13. Do not assert the SQL text of a migration. Assert its result.
14. Contract tests pin shape, not full business behavior. Behavior goes to the per-RPC files in `rpcs/admin/` and `rpcs/jury/`.

#### RLS isolation pattern

A forbidden cell must be asserted in the way the policy behaves.
Use `throws_ok` with `42501` when the policy raises, and `is(count, 0)` when RLS silently filters rows.
A policy that should raise but only filters is a bug, because it can leak the existence of rows.
Allowed cells assert exact row counts with `results_eq`.
The matrix is roles (`anon`, tenant A, tenant B, super admin) by operation (`SELECT`, `INSERT`, `UPDATE`, `DELETE`).
Copy [sql/tests/rls/periods_isolation.sql](../sql/tests/rls/periods_isolation.sql) as the template.

```sql
BEGIN;
SELECT plan(N);
SELECT pgtap_test.seed_two_orgs();
SELECT pgtap_test.become_a();
SELECT is(
  (SELECT count(*) FROM public.jurors WHERE organization_id = '<org_b>'),
  0::bigint,
  'tenant A admin sees zero tenant B jurors'::text
);
SELECT * FROM finish();
ROLLBACK;
```

#### RPC contract and state-mutation pattern

A contract test checks, in order: the function exists (`has_function`), argument names and types, return type (`function_returns`), the role gate, the invalid-input gate and the error code.
A state-mutation test then checks the side effects: the changed row, revoked tokens, one audit row and a clean second call.
Templates:

- Contract: [sql/tests/rpcs/contracts/admin_resolve_unlock_request.sql](../sql/tests/rpcs/contracts/admin_resolve_unlock_request.sql).
- State mutation: `sql/tests/rpcs/admin/close_period.sql`, `publish_period.sql`, `jury_finalize_submission.sql`.
- Trigger and derived columns: [sql/tests/triggers/audit_chain.sql](../sql/tests/triggers/audit_chain.sql).

#### Period lock: two layers

Period-lock immutability is enforced twice: by RLS policies and by `BEFORE` triggers that call `_assert_period_unlocked()`.
Test the layers separately.
If RLS regresses, the trigger still blocks writes and a combined test passes unnoticed.
If the trigger guard regresses, RLS still filters reads and the same thing happens.
Any feature with a frozen terminal state (closed period, archived project, locked juror) copies this structure:

1. An RLS policy on the table, pinned in `sql/tests/rls/<table>_isolation.sql`.
2. A trigger that calls a central guard helper.
3. A trigger test, as in [sql/tests/triggers/period_lock.sql](../sql/tests/triggers/period_lock.sql), that checks each child table on its own. It asserts the rejection and the super-admin escape hatch.

### 11.6 Edge Function tests

Each Edge Function is tested with Deno's runner.
Tests live in `supabase/functions/<fn>/index.test.ts`.
The harness in `supabase/functions/_test/harness.ts` and the mock in `_test/mock-supabase.ts` replace the Supabase client and the network.
`npm run test:edge` is the same as `cd supabase/functions && deno test --allow-net --allow-env --allow-read --import-map=_test/import_map.json`.
`--allow-env` is needed because the functions read the Supabase URL and the service-role key.

The harness provides these helpers:

- `captureHandler(modulePath)` loads a function's handler without starting a server.
- `makeRequest(...)` builds a `Request`. `readJson(res)` reads the response.
- `setDefaultEnv()` and `clearSupabaseEnv()` patch the environment.
- `stubFetch(...)` stubs outbound HTTP, for example the SMTP or third-party calls.

Rules:

1. Always POST. Test that another method is rejected, and that `OPTIONS` returns the CORS headers.
2. Every function has a `schema.ts` (Zod) and an `index.test.ts`. The test parses the response with the schema. The frontend imports the same schema, so a shape change fails on both sides. `npm run check:edge-schema` enforces this and excludes `_shared`, `_test` and `_preview`.
3. Every custom-auth function needs three tests at least: no token returns 401, a wrong role or tenant returns 403, and the right caller returns 200 with the expected shape.
4. Never mock `auth.getUser` to always succeed. Always include the no-token and wrong-role cases.
5. Test the service-role write after the auth check, so the gate cannot be bypassed.
6. Call the handler directly with a `Request`. Do not start an HTTP server and do not call real Supabase.
7. Test Kong bypass handling (`verify_jwt = false`) for functions that use it. `execution_time_ms` near 0 in logs means Kong rejected the request.
8. Audited actions must fail with 500 when the audit write fails. See [Audit system](#9-audit-system).

The frontend side of an Edge call is a separate unit test:

- `src/shared/api/core/__tests__/invokeEdgeFunction.test.js` tests the invocation wrapper.
- `src/shared/api/edge/__tests__/edgeFunctions.test.js` tests argument shape and response handling per function.

The harness does not prove a deployed function works.
To verify a deployment, deploy to both projects in the same step (see [Deployment and migrations](#14-deployment-and-migrations)), call it from the demo app or with `curl` and a super-admin JWT, and read the Edge Function logs.
`scripts/smoke-edge-functions.mjs` is the deployed-function smoke check. The `edge-fn-smoke.yml` workflow runs it daily against the demo project.

Template for a new function: `supabase/functions/notify-unlock-request/` (`schema.ts` and `index.test.ts`).

### 11.7 Skip policy and baseline

The number of skipped tests may only go down.
`scripts/check-no-skip.js` counts `it.skip(`, `test.skip(`, `describe.skip(` and `qaTest.skip(` in `src/` and `e2e/`.
CI fails when the count is above `baselineSkipCount` in [docs/qa/skip-baseline.json](qa/skip-baseline.json).
Run it with `npm run check:no-skip`.

To add a skip:

1. Add a comment that states the blocker and links the tracking issue, for example `test.skip(); // Blocked: <reason> - tracked in <issue>`.
2. In `docs/qa/skip-baseline.json`, increment `baselineSkipCount`, add the file to `breakdown` and update `lastUpdated`.
3. Explain in the change description why the test cannot run, what unblocks it and when the skip goes away.

To remove a skip, delete the call or turn it into a `test()`, decrement `baselineSkipCount` and drop the file from `breakdown` when its count reaches 0.
Prefer an `expect()` assertion over a `test.skip()` data guard, so that missing seed data fails loudly.
Never leave a skip without a reason comment.

### 11.8 E2E tests (Playwright)

E2E tests drive a real browser against a real Supabase stack.
They assert user-visible behavior through the full path: Vite app, Kong, PostgREST, Postgres and RLS.
E2E is for journeys that span at least three of: auth, RPC, RLS, Realtime, Edge Function, autosave and browser storage.
Keep the set small. Anything narrower goes to a lower layer.
First-time setup: `npx playwright install`.
That command is needed again after `rm -rf node_modules`.
The error `Executable doesn't exist at .../chrome-headless-shell` means the browsers are missing.

#### Target environment

E2E runs only against an isolated Supabase test project, never prod or demo.
In CI the workflow starts a local Supabase stack and seeds it (`.github/actions/start-local-supabase`).
Locally, copy `.env.e2e.example` to `.env.e2e.local` and fill it in.
`playwright.config.ts` loads `.env.e2e.local` first (override) and `.env.local` second.
A variable missing from `.env.e2e.local` is filled from `.env.local`, which may point at a different project.
Keep every E2E value in `.env.e2e.local`. Never put E2E credentials in `.env.local`.
The variable names are in `.env.e2e.example`. Three groups of variables select the target project, and all three must name the dedicated test project:

- `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`: used by the browser app that Playwright starts and by `e2e/global.setup.ts`.
- `VITE_DEMO_SUPABASE_URL` and `VITE_DEMO_SUPABASE_ANON_KEY`: used by the app's `/demo` routes and by the demo specs, which send write requests directly with them ([e2e/demo/read-only.spec.ts](../e2e/demo/read-only.spec.ts)). `.env.e2e.example` does not list them, so a value in `.env.local` fills the gap. Set both in `.env.e2e.local` to the test project, or make sure neither file sets them.
- `E2E_SUPABASE_URL` and `E2E_SUPABASE_ANON_KEY`: used by the fixture and seed helpers.

The other main variables are:

- `SUPABASE_SERVICE_ROLE_KEY`: the test project's service-role key, used by fixtures, seed helpers and global setup.
- `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD`.
- `E2E_JUROR_NAME`, `E2E_JUROR_DEPT` and `E2E_JUROR_PIN`.
- `E2E_BASE_URL`: defaults to the port set in `playwright.config.ts`.
- Per-area tenant and period IDs, such as `E2E_ORG_ID`.

See [Environment variables](#13-environment-variables).
`e2e/helpers/supabaseAdmin.ts` refuses to start when `E2E_SUPABASE_URL` is unset, or when it equals a hosted `VITE_SUPABASE_URL`.
That guard catches one misconfiguration only. It does not prove that either group points at the test project.
Before every local run, confirm that `VITE_SUPABASE_URL`, `VITE_DEMO_SUPABASE_URL` (if set), `E2E_SUPABASE_URL` and the service-role key all belong to the dedicated test project.

Playwright starts its own server through the `webServer` block of `playwright.config.ts`, on a port different from the dev server, which may run against `.env.local`.
Locally `reuseExistingServer` is on, so stop any other server on that port before a run.

#### Projects

The projects are defined in `playwright.config.ts`, which holds the exact scope of each.
They fall into four groups:

- Default projects (`admin`, `other`, `maintenance`) run on every push and pull request.
- `a11y` and `visual` run nightly through the cron in `.github/workflows/e2e.yml`, and on manual dispatch.
- `perf` (concurrent jurors) runs only by hand: `npx playwright test --project=perf`.
- `screenshots` (product-tour images from `/demo/*`) runs only with `npm run screenshots`.

Run one project with `npm run e2e -- --project=<name>`.
`maintenance-mode` toggles a platform-wide flag that blocks every non-super-admin page, so it runs alone.
In CI each job uses one worker, because specs mutate shared database state. Retries are set in `playwright.config.ts`.
Mark a spec that needs serial execution with `test.describe.serial(...)`.
Tenant-isolation specs assume fixed seeded UUIDs, so they must not share a worker with specs that mutate the same entities.

#### Folder layout

Specs are grouped by area under `e2e/` (`admin/`, `auth/`, `jury/`, `demo/`, `security/`, `a11y/`, `visual/`, `perf/`, `screenshots/`).
Page Object Models are in `e2e/poms/`, fixtures in `e2e/fixtures/`, helpers in `e2e/helpers/` and the one-time setup in `e2e/global.setup.ts`.

#### Authentication

[Global setup](../e2e/global.setup.ts) signs in once per configured admin role through Supabase Auth. It saves each session locally as `e2e/.auth/<role>.json`. Git ignores these files because they contain credentials.
Projects that need an admin load the saved session as `storageState`. The `other` project starts unauthenticated. See `playwright.config.ts`.
Juror specs use the entry-token flow.
Never sign in inline inside a test body. Use `LoginPom.signIn()`, except in specs that test login itself.
Do not share a browser context across tests. Each test assumes it starts without a session.

#### Page Object Models

Every major page has a POM in `e2e/poms/` that extends `BasePom`.
Specs call POM methods and never use selectors directly, so a UI refactor breaks one POM file and not many specs.
Write the POM before the spec for a new admin page.

`data-testid` rules:

1. Every interactive element a spec touches already has a `data-testid`. If it does not, add the attribute first and do not fall back to text, role or placeholder selectors.
2. Names follow `{scope}-{component}-{element}`, lowercase with hyphens: `admin-login-email`, `orgs-row-kebab`, `jury-pin-digit-0`.
3. Shared primitives (`FbAlert`, `Modal`, `Drawer`, `ConfirmDialog`, `CustomSelect`) take the test id as a prop. Add the pass-through on first use.
4. A test id change adds the attribute only. Do not rename props or move markup, because unit tests may depend on the markup.
5. In a POM, use `BasePom.byTestId(id)` as the only accessor.
6. Run `grep -r "data-testid" src/ e2e/` before adding one, to avoid duplicates.

#### Fixtures and data

`e2e/fixtures/seed-ids.ts` holds the UUIDs of the deterministic seed.
The demo seed is generated by `scripts/generate_demo_seed.js` and is never executed by hand.
Fixture setup and cleanup may write through the service-role `adminClient` (`e2e/helpers/supabaseAdmin.ts`, `scoringFixture.ts`).
Arrange through the database when the UI path is not what the test checks.
Act and assert through the UI or the production RPC when that behavior is the property under test.
Teardown must unlock before it deletes when the state machine has a frozen terminal state, because the lock trigger also blocks `DELETE`.

#### Rules for specs

- Wait for an event, not for time. Use `expect(...).toBeVisible({ timeout })` or `waitFor`. Never use `page.waitForTimeout`.
- Use relative paths. The base URL comes from the config.
- Do not retry an RPC to hide a race. Fix the cause.
- Do not grant `EXECUTE` on an admin RPC to `anon` and do not bypass RLS to make a test pass.
- Keep snapshots few. A text assertion is usually enough.
- Realtime: use the two-context pattern, one spec per admin surface. Context A (UI) opens the page and observes. Context B changes the data through the real RPC with the service-role client. Context A must show the change within a bounded timeout without a refresh. A fixture `INSERT` is not accepted, because the real write defines the Realtime payload. Reference: `e2e/admin/periods-realtime.spec.ts`.
- A hook that fires RPCs on mount must gate on `!authLoading && <role>`, as in `OrganizationsPage.jsx`. A page that fires RPCs before the auth state is ready is the first thing to fix when a spec fails with permission errors.

#### Debugging a failing spec

Work in this order before changing a selector or a hook:

1. Run `npm run e2e -- --grep "<spec>" --headed --workers=1`. Check the status code, the `Authorization` and `apikey` headers and the payload of each failing request.
2. Read the Supabase logs for the call. The `role` field tells the cause:
   - `anon` with `permission denied`: the JWT was not attached. This is a timing or session problem, not a missing grant.
   - `authenticated` with `unauthorized`: the function's own role check failed. Check the membership the function needs.
   - `authenticated` with `permission denied`: a `GRANT EXECUTE` is missing in the migration.
   - `execution_time_ms` near 0: Kong rejected the JWT before the function ran.
3. Check the function with `pg_get_functiondef(...)`.
4. Suspect the test first. Most failures are an assertion that runs before the navigation or request finishes.

The auth sequence behind these failures: after sign-in, `AuthProvider` receives `SIGNED_IN`, loads memberships, sets organizations and computes `isSuper`, and only then can pages fire RPCs with the JWT.
Never delete or bypass the Supabase SDK session key to implement session-only persistence. `supabaseClient.js` routes the key to `sessionStorage` or `localStorage` through the storage adapter.

#### Reporting

Each run writes an HTML report, a JSON result file and, after `npm run e2e:excel`, an xlsx summary, all under `test-results/`.
CI uploads the Excel summary and the raw results as separate artifacts for each job.

Reference specs to copy from:

- Admin CRUD with drawer: `e2e/admin/jurors-crud.spec.ts`.
- Admin RPC and database check: `e2e/admin/settings-save.spec.ts`.
- Realtime: `e2e/admin/periods-realtime.spec.ts`.
- Two-role flow: `e2e/admin/unlock-request.spec.ts`.
- Jury flow: `e2e/jury/happy-path.spec.ts`.
- Tenant isolation smoke: `e2e/security/tenant-isolation.spec.ts`.

#### Accessibility and visual tests

Accessibility specs use `@axe-core/playwright`. Serious and critical violations fail the run. Lower severities are reported only.
Visual specs compare screenshots on a short list of design-stable screens.
Snapshots are stored next to the spec in `<spec>-snapshots/`, without a platform suffix, so snapshots made on macOS also work on Linux CI.

### 11.9 CI gates

All gates run in `.github/workflows/ci.yml` unless stated.
A red gate blocks merge. Fix the drift, or update the gate and say why.

| Gate | What it checks |
| --- | --- |
| `npm run check:no-native-select` | UI uses `CustomSelect`, never a native `<select>`. |
| `npm run check:no-nested-panels` | No nested panel backgrounds in cards. |
| `npm run check:no-table-font-override` | Tables do not override the shared font. |
| `npm run check:js-size` | JS/JSX files stay under the size limit (limits in `scripts/check-js-file-size.mjs`). |
| `npm run check:css-size` | CSS files stay under the size limit (limits in `scripts/check-css-file-size.mjs`). |
| `npm run check:db-types` | `src/types/db.generated.ts` matches the live schema. With no access token (fork PRs) it only checks that the file exists and exports `Database`. |
| `npm run check:rls-tests` | Every RLS-enabled table has `sql/tests/rls/<table>_isolation.sql`. |
| `npm run check:rpc-tests` | Every `public.rpc_*` has a contract test in `sql/tests/rpcs/`. |
| `npm run check:audit-rpc-tests` | Every audit-emitting RPC has a test that references `audit_logs`. |
| `npm run check:edge-schema` | Every Edge Function has `schema.ts` and an `index.test.ts` that parses with it. |
| `npm run check:no-skip` | The skip count is not above the baseline. |
| `npm run check:guideline-coverage` | Prints which Testing rules of the repository guidelines have matching tests. It is informational: see `scripts/check-guideline-coverage.mjs` for its exit policy. Do not let its pass rate drop. |
| Coverage thresholds | `vitest --coverage` fails below the thresholds in [11.4](#coverage-thresholds). |
| Unit tests, build | `npx vitest run`, `npm run build`. |
| Edge tests | `deno test` for all functions. |
| Migrations and pgTAP | Migrations `001` to `010` apply to a fresh Postgres, then `pg_prove` runs the suite. |
| E2E | `admin`, `other` and `maintenance` projects in `e2e.yml`. |

Workflows and schedule:

The `cron` entry in each workflow file holds its schedule.

| Workflow | Trigger | Content |
| --- | --- | --- |
| `ci.yml` | every push and PR | unit, build, gates, Deno, migrations and pgTAP, drift checks, Allure and Excel reports |
| `e2e.yml` | every push and PR; scheduled | `admin` (sharded), `other`, `maintenance`; scheduled `a11y` and `visual` |
| `edge-fn-smoke.yml` | scheduled | smoke check of deployed Edge Functions on the demo project |
| `demo-db-reset.yml` | scheduled; manual dispatch | regenerate the demo seed and run post-seed assertions |
| `db-backup.yml` | scheduled; manual dispatch | `pg_dump` of the production database |

Keep the whole PR pipeline short.
A slow check moves to the nightly job. It is not absorbed silently.

### 11.10 Writing a test for a new feature

Pick the layer for each property before writing code.
Work from the bottom up, so each upper layer rests on a verified lower layer:

1. pgTAP: RLS isolation file for any new table, contract file for any new RPC, trigger test for any new trigger.
2. Edge Function: `schema.ts` and `index.test.ts`.
3. Unit: pure logic first, then the hook state machine, then conditional components. Mock only at `@/shared/api`.
4. E2E: only the journey that no lower layer can prove (Realtime delivery, a lifecycle across several RPCs, a two-role flow).

A feature with fewer risk properties needs fewer layers.
Delete the layer that has nothing to prove instead of adding a stub for symmetry.
`Periods` is the model for a feature with the widest risk surface. Copy its test files across all layers: `sql/tests/triggers/period_lock.sql`, `sql/tests/rpcs/contracts/admin_publish_period.sql`, the `notify-unlock-request` Edge Function, `useManagePeriods.lockEnforcement.test.js` and the `e2e/admin/periods*.spec.ts` specs.

For a bug, find the layer that should have caught it, add the test there and then fix the code.
Update tests and docs in the same change, and update every call site when an API response shape changes.
After a library-level change to `fieldMapping.js`, run its tests.

### 11.11 Smoke checklist before a jury day

CI uses ephemeral databases, so a manual smoke check on the real environment is also required.
Run it 24 hours before an evaluation event, after any deploy in the 48 hours before an event, and after any migration that touches `periods`, `jurors`, `entry_tokens`, `score_sheets` or RLS policies.
Allow about 20 minutes.
Rehearse it once a quarter against the demo environment.
Before a rehearsal writes anything on demo, confirm that the active connection is the `vera-demo` project ([§16.3](#163-demo-seed-broken), Step 1). The `/demo` path alone does not prove it.
Check that the address bar reads `/admin`, not `/demo/admin`, before starting.

Pre-flight:

- [ ] CI is green on `main`, and the production URL serves the build of the expected commit.
- [ ] The production Supabase project answers `SELECT 1`, and its status page shows no incident.
- [ ] The `platform-metrics` Edge Function returns 200 for a super admin. This exercises the Kong plus custom-auth path.
- [ ] Look up the event's period by its id. It is published (`is_locked = true`), `closed_at` is NULL, and its readiness indicator on the Periods page is all green.
- [ ] `period_criteria` has rows for the period, and every juror pre-registered for this period (added by an admin on the Jurors page with this period selected) has a `juror_period_auth` entry. A juror who registers at the identity step gets that entry only at first sign-in, so a missing entry for such a juror is not an error.
- [ ] The period has exactly one active entry token (`is_revoked = false`), and its `expires_at` is after the end of the event. A period has one active token at a time, so every juror uses the same link. The token lifetime is a super-admin security-policy setting.
- [ ] No token of an earlier period is still active.

Manual walk on production:

- [ ] Admin: sign in at `/admin` with the tenant admin's real account and reach the overview within 3 seconds. Check Periods, Jurors, Projects, Entry Control and Audit Log (today's `auth.admin.login.success` row). Sign out and expect a redirect to `/login`.
- [ ] Juror: open the event's link (`/eval?t=<token>`) in a fresh incognito window and check that the identity step appears. Stop there. Do not submit the identity form on production: a first registration creates a `jurors` row, a pending PIN and a `data.juror.auth.created` audit row. Rehearse the full first-registration path, and expect that audit row, on the demo or another dedicated environment, after the connection check above.
- [ ] Super admin: Organizations lists every tenant, and another tenant's Period drawer shows only that tenant's data.

During the event, watch the Audit Log filtered by `data.score.submitted`, the Overview page and the Supabase logs.
Deploy no code. Only configuration changes (PIN reset, edit-mode grant) are allowed. Generate a new entry token only if the current one is expired or compromised. It revokes the link every juror holds, so share the new link with every juror.

After the event:

- [ ] Close the period from its row menu (`rpc_admin_close_period`). The period has been locked since Publish, and the lock alone does not stop scoring. Close stops score saves and revokes the active entry token. An edit-mode grant does not lift Close. To correct scores later, Reopen the period first.
- [ ] Check that `closed_at` is set on the period and that a `period.close` audit row exists.
- [ ] Check that rankings render, export the rankings to xlsx, and create a backup. Check its project and score-sheet counts against the database ([§15.2](#152-backup-and-recovery)).
- [ ] Review the day's audit log for unexpected `permission_denied` failures, PIN lockouts that were not unlocked and repeated `auth.admin.login.failure` rows. Those login-failure rows carry no organization, so only a super-admin sees them, and they are written by the client: confirm real rejections in the Auth logs.

## 12. Development workflow

### 12.1 Getting started

Prerequisites:

- Node.js 20 or newer, with npm.
- A Supabase project for development. Use an isolated project; never develop against `vera-prod`. To provision one, follow [§14.1](#141-provisioning-a-supabase-project).

Setup:

```bash
git clone https://github.com/<your-org>/VERA.git
cd VERA
npm install
cp .env.local.example .env.local   # then fill in the values (§13)
npm run dev
```

The dev server runs on `http://localhost:5173`. Main routes:

- `/`: landing page
- `/login`: admin sign-in
- `/demo`: demo admin auto-login, served by the demo Supabase project
- `/eval`: jury entry-token gate

Tests:

```bash
npm run test -- --run   # Vitest, single run
npm run e2e         # Playwright; needs .env.e2e.local pointing at an isolated test project
```

Playwright browsers download on demand; run `npx playwright install` before the first E2E run. Test conventions are in [Testing](#11-testing). `npm run screenshots` regenerates product-tour screenshots. No CI workflow runs it.

| Symptom | Likely cause |
| --- | --- |
| `npm run dev` fails with module errors | `package-lock.json` changed; run `npm install` again. |
| `/admin` redirects to `/register` | Your Auth user has no active membership. Request to join the organization and have one of its admins approve it ([§3.4](#34-onboarding-paths)). |
| Playwright cannot find browsers | Run `npx playwright install`. |
| An Edge Function returns 401 with near-zero execution time | Kong rejected an ES256 JWT; see [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email). |

### 12.2 Contributing rules

The maintainer’s local `CLAUDE.md` takes precedence if these rules conflict. [Git ignores](../.gitignore) that file and the local planning directory.

- **Branching.** Work directly on `main`. There are no feature branches, no worktrees and no pull requests. Commit and push only when the maintainer asks.
- **Shared checkout.** Several sessions can work in the same checkout. Review the diff before staging, stage by path, and read `git diff --cached` before committing.
- **Commit messages.** Short imperative subject with a scope prefix (`fix(e2e): …`, `feat: …`, `chore: …`, `test: …`, `docs: …`), under about 70 characters. Add a body that explains why when the subject is not enough. Run `git log --oneline -20` for examples.
- **Done means verified.** Tests and build pass, and the affected pages work in the running app against a real database with no console errors. Update tests and docs in the same change.
- **Gates before finishing.** `npm run test -- --run`, `npm run build`, and the relevant sentinels: `npm run check:no-native-select`, `npm run check:no-nested-panels`, `npm run check:no-table-font-override`, `npm run check:js-size`, `npm run check:css-size`, `npm run check:db-types`, `npm run check:rls-tests`, `npm run check:rpc-tests`, `npm run check:edge-schema`, `npm run check:guideline-coverage`. CI also runs pgTAP on a fresh database and the E2E suites. A failing sentinel is fixed, or the sentinel is changed with the reason in the commit body.
- **Database changes** follow [§14.3](#143-migration-workflow).
- **Larger work** (more than three files, a migration with callers, a new test suite) gets a local plan folder at `.claude/internal/plans/YYYY-MM-DD-<slug>/`.
- **Code style.** Follow the project UI conventions: `lucide-react` icons, `<FbAlert>` errors, `ConfirmDialog`, `CustomSelect`, file-size ceilings, and storage access only through [src/shared/storage/keys.js](../src/shared/storage/keys.js).

## 13. Environment variables

The example files are the reference list: [.env.local.example](../.env.local.example) for the app and [.env.e2e.example](../.env.e2e.example) for Playwright. Copy one to `.env.local` or `.env.e2e.local`. Never commit the filled-in copies; they are git-ignored.

### 13.1 Browser build (prefix VITE_)

Vite inlines these at build time, so they must be safe to expose. RLS enforces access.

- **Supabase client:** `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` select the production project. `VITE_DEMO_SUPABASE_URL` and `VITE_DEMO_SUPABASE_ANON_KEY` select the demo project for `/demo/*` routes.
- **Demo showcase:** `VITE_DEMO_ADMIN_EMAIL` and `VITE_DEMO_ADMIN_PASSWORD` drive the `/demo` auto-login; `VITE_DEMO_ENTRY_TOKEN` lets the demo jury flow skip the QR step.
- **Optional:** `VITE_TURNSTILE_SITE_KEY` turns on Cloudflare Turnstile on the admin login screen. When it is set, email and password sign-in stays disabled until the check passes. Set it only together with captcha protection in Supabase Auth.
- **Test-only:** `VITE_E2E` turns off realtime subscriptions during E2E runs.

`VITE_RPC_SECRET` still appears in the example files and [playwright.config.ts](../playwright.config.ts) but is not read by the app. Do not set it on Vercel.

### 13.2 E2E (prefix E2E_)

Playwright reads the base URL, the isolated test project's URL and keys, admin and tenant-admin credentials, and per-area fixture IDs (organizations and periods). Specs skip when their IDs are missing. None of `E2E_SUPABASE_URL`, the `VITE_SUPABASE_URL` that Playwright loads, or the `VITE_DEMO_SUPABASE_URL` it loads may point at prod or demo; see [Target environment](#target-environment). In CI, [.github/workflows/e2e.yml](../.github/workflows/e2e.yml) starts a local Supabase in the runner and fills these from its outputs, so E2E needs no project secrets there.

### 13.3 Edge Function secrets

Set these per project (`vera-prod` and `vera-demo`) under Project Settings → Edge Functions → Secrets. Each function reads them with `Deno.env.get`.

| Group | Names | Effect when missing |
| --- | --- | --- |
| Runtime | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Injected by Supabase; do not set. |
| Email | `RESEND_API_KEY`; optional `NOTIFICATION_FROM`, `NOTIFICATION_LOGO_URL`, `NOTIFICATION_APP_URL` and its per-environment variants | No email is sent. Functions report this differently: some record `skipped_no_key`, some record a send error, some only log it. Each function's `index.ts` shows which. Branding falls back to code defaults; without `NOTIFICATION_LOGO_URL` the header logo comes from the project's `vera_logo` bucket (§7.6). |
| Cron callers | `AUTO_BACKUP_SECRET`, `AUDIT_SWEEP_SECRET` | `auto-backup` and `audit-anomaly-sweep` reject the cron call. |
| Audit sink and anchoring | `AUDIT_SINK_WEBHOOK_URL`, `AUDIT_SINK_API_KEY`, `AUDIT_ROOT_SIGNING_SECRET`, `AUDIT_TRUSTED_PROXY_DEPTH` | No off-site copy, no signed roots, legacy IP parsing (§9). |
| Webhooks | `WEBHOOK_HMAC_SECRET` | See [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email). |

The cron jobs also read Vault entries named `supabase_url`, `auto_backup_secret` and `audit_sweep_secret`. Each cron secret in Vault must equal the matching function secret. The setup steps are in the comments of [sql/migrations/008_platform.sql](../sql/migrations/008_platform.sql) and [sql/migrations/009_audit.sql](../sql/migrations/009_audit.sql).

`RPC_SECRET`, `ALLOWED_ORIGINS`, `ALLOW_WILDCARD_ORIGIN`, `DEMO_MODE`, `DEMO_BYPASS_UIDS` and `VITE_DEMO_BYPASS_UIDS` still appear in the example files but no function or app code reads them.

### 13.4 GitHub Actions secrets

Each workflow in [.github/workflows/](../.github/workflows/) names the secrets it needs. The groups are:

- **Database URLs** (`DATABASE_URL`, `DEMO_DATABASE_URL`) for the scheduled `pg_dump` and demo reset.
- **Supabase management** (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF_PROD`, `SUPABASE_PROJECT_REF_DEMO`) for `npm run check:db-types` and the notification secret sync.
- **Notification branding** (the NOTIFICATION_ secrets), which [.github/workflows/notification-secrets-sync.yml](../.github/workflows/notification-secrets-sync.yml) pushes into both projects' function secrets.
- **Demo client values** (the VITE_DEMO_ secrets) for the screenshot workflow, and E2E_ values for the performance workflow.

## 14. Deployment and migrations

VERA runs as one Vercel frontend and two Supabase projects: `vera-prod` (real data) and `vera-demo` (showcase). Every schema change and every Edge Function deploy goes to both projects in the same step, through the Supabase MCP server. Never write project refs or deployment IDs into docs.

### 14.1 Provisioning a Supabase project

1. Create the project in the Supabase dashboard (name, database password, region). Repeat for the second environment.
2. Apply the schema (14.2) from a fresh database.
3. For the demo project only, load the demo seed ([§15.1](#151-demo-environment)).
4. Bootstrap the first super-admin. Create the user under Authentication → Users (or through the app's sign-up), then insert the membership:

   ```sql
   INSERT INTO memberships (user_id, organization_id, role, status)
   VALUES ('<auth.users.id>', NULL, 'super_admin', 'active');
   ```

   Later tenant admins arrive through the in-app invite flow (`invite-org-admin`) or an approved organization application.
5. Deploy every function in [supabase/functions/](../supabase/functions/) through the Supabase MCP server. Auth posture per function is in its `config.toml` and in [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email).
6. Set the function secrets and the Vault entries (§13.3).
7. Fill `.env.local` with the URL and anon key from Project Settings → API.
8. Verify: run `npm run dev`, sign in as the super-admin, create a test organization, set up a period in the Setup Wizard (`/admin/setup`), generate an entry token, and open its URL in a private window. You should pass the `/eval` gate and move through identity, PIN, progress, evaluation and completion.

Admin RPCs are called directly through `supabase.rpc`. Each checks the caller's membership with a helper such as `_assert_org_admin()` or `_assert_super_admin()`, or with an inline membership check. `_assert_tenant_admin()` is a separate email-verification gate, not a membership check. See [SQL authorization helpers](#36-sql-authorization-helpers).

### 14.2 Migration modules

The schema is snapshot-based. Each file under [sql/migrations/](../sql/migrations/) holds the final state of one subsystem, and the files are applied in numeric order to a fresh database. [sql/README.md](../sql/README.md) is the authoritative module index.

The modules are grouped by subsystem: extensions, tables, helpers and triggers, RLS, jury RPCs, admin RPCs, identity, platform, audit, and a one-time data file for known chain breaks. [sql/migrations/000_dev_teardown.sql](../sql/migrations/000_dev_teardown.sql) drops everything; it is for disposable dev/test databases only, never prod or demo.

### 14.3 Migration workflow

Rules:

1. Fix the module file itself; never add a patch file. Schema goes to `002`, RLS to `004`, jury RPCs to `005`, admin RPCs to `006a` or `006b`.
2. Add a new file only for a new subsystem or a one-time production data migration.
3. Backfills are idempotent (`UPDATE … WHERE column IS NULL`).
4. Apply every changed SQL block to `vera-prod` and `vera-demo` in the same step. Never one before the other.
5. Update [sql/README.md](../sql/README.md) in the same change.
6. Never execute [sql/seeds/demo_seed.sql](../sql/seeds/demo_seed.sql) by hand; regenerate it with [scripts/generate_demo_seed.js](../scripts/generate_demo_seed.js).

Steps:

1. Edit the module in `sql/migrations/`.
2. Apply `001` through `010` to a fresh scratch database and run the pgTAP suite in `sql/tests/` (see [sql/tests/RUNNING.md](../sql/tests/RUNNING.md)).
3. Run the drift sentinels:

   ```bash
   npm run check:db-types     # fails if src/types/db.generated.ts differs from the live schema; regenerate with npm run gen:db-types
   npm run check:rls-tests    # every isolated table must have an RLS test
   npm run check:rpc-tests    # every admin RPC must have a paired test
   ```

4. Apply the changed SQL to both live projects in the same step with the Supabase MCP `apply_migration` tool.
5. Confirm with `list_migrations` on both projects that the change landed.
6. Commit the module, [sql/README.md](../sql/README.md) and any `src/types/db.generated.ts` regenerated with `npm run gen:db-types` together.

When something goes wrong:

- **Partially applied.** Postgres logs show "function not found" for a function the module defines. Do not re-apply the whole module. The snapshot files also hold unconditional `CREATE TABLE`, `CREATE TRIGGER` and `CREATE POLICY` statements, which fail on objects that already exist. Find the missing objects in the system catalogs (`pg_proc`, `pg_policies`, `information_schema` and the trigger catalog). Test only the needed blocks on a separate database, then apply them to both projects.
- **Applied to one project only.** Compare `list_migrations` on both and apply the missing change to the lagging project.
- **`npm run check:db-types` fails.** The committed types drifted from the live schema. Run `npm run gen:db-types`, commit, and find the migration that caused the gap.

Edge Functions follow the same rule: deploy with the MCP `deploy_edge_function` tool to both projects in the same step. Skipping demo leaves it on the old code without any error.

### 14.4 Vercel frontend

The frontend is a static Vite build on Vercel.

| Setting | Value |
| --- | --- |
| Framework | Vite |
| Build command | `npm run build` |
| Output directory | `dist` |

[vercel.json](../vercel.json) rewrites every path to `index.html` so client-side routes work. `base: '/'` in [vite.config.js](../vite.config.js) keeps assets at the domain root. Set the VITE_ variables (§13.1) under Project Settings → Environment Variables. A push to `main` deploys automatically; the dashboard can redeploy or promote an earlier build.

To verify a deploy, open the site, sign in as an admin, and follow a valid entry-token link to `/eval`. If admin RPCs fail with `unauthorized`, 401 or 403, read the Postgres error through the MCP server first. Then check the membership condition of the RPC that was called; the helpers and inline checks differ (see [SQL authorization helpers](#36-sql-authorization-helpers)). Usual causes are a missing membership in the target organization, a membership the RPC does not accept, or a JWT from another Supabase project. The error `email_verification_grace_expired` comes from `_assert_tenant_admin()`, the email-verification gate.

Vercel preview builds use the production Supabase variables unless the Preview environment gets its own values.

## 15. Operations

VERA has no dedicated APM such as Sentry or Datadog. The operational signals are:

- **Supabase logs** for Postgres, Edge Functions and Kong, read through the Supabase MCP server. Start here for any backend issue.
- **The audit log** (§9).
- **Vercel deployment logs** for build and frontend runtime errors.
- **Scheduled probes:** [.github/workflows/db-health.yml](../.github/workflows/db-health.yml) probes the database and Auth of both projects, and [.github/workflows/edge-fn-smoke.yml](../.github/workflows/edge-fn-smoke.yml) smoke-tests the deployed functions.
- **Browser console and Network panel** during a live session.

On-call staff need working access to the Supabase MCP server and to Vercel before an event.

### 15.1 Demo environment

The demo is what prospective tenants see from "Try the demo".

| Component | Detail |
| --- | --- |
| Frontend | The production Vercel deployment under `/demo/*`. The pathname selects the demo Supabase client. If the demo URL or key is missing from the build, that client uses the default connection instead, so confirm the active project independently ([§16.3](#163-demo-seed-broken), Step 1). |
| Backend | The `vera-demo` project, with its own database, Auth and functions. |
| Data | A deterministic seed, [sql/seeds/demo_seed.sql](../sql/seeds/demo_seed.sql), generated by [scripts/generate_demo_seed.js](../scripts/generate_demo_seed.js). |
| Auto-login | `/demo` signs in with `VITE_DEMO_ADMIN_EMAIL` and `VITE_DEMO_ADMIN_PASSWORD`, then opens the admin shell. |
| Jury showcase | `VITE_DEMO_ENTRY_TOKEN` is the entry value the demo jury flow uses for `/demo/eval`. It is not always a real entry token. |

The seed is a believable cross-section of VERA use. It has several organizations with different accreditation styles, jurors and projects across current and archived periods, designed score patterns, recent audit activity with a valid hash chain, and identity fixtures (a super-admin and tenant admins). The generator is the inventory.

The seed is reproducible. The generator uses a fixed random seed, so a re-run produces the same UUIDs, names and scores. Period dates are anchored to the generation date, so the current period stays current. Changing the random seed changes every UUID and breaks external links to old IDs, such as E2E fixtures.

How the seed reaches demo:

- The scheduled workflow [.github/workflows/demo-db-reset.yml](../.github/workflows/demo-db-reset.yml) regenerates the seed, applies it to `vera-demo` with `psql` over `DEMO_DATABASE_URL`, and runs a post-seed smoke check: fixture organizations present, a locked fixture juror, an active entry token, and an intact organization-less audit chain. It also runs on demand from the Actions tab. The workflow applies the seed to whatever database `DEMO_DATABASE_URL` names and does not check that target. Before a manual run, follow [§16.3](#163-demo-seed-broken), Step 3.
- The seed starts with `TRUNCATE … CASCADE` on application tables and deletes every Auth user except the demo super-admin. It replaces the demo data; it does not merge.

Rules:

1. Never apply the seed to `vera-prod`. It truncates application tables and would destroy tenant data.
2. Agents and developers never execute the seed by hand; the scheduled workflow applies it.
3. Never edit [sql/seeds/demo_seed.sql](../sql/seeds/demo_seed.sql) by hand. Change the generator, run `npm run seed:demo` (or `node scripts/generate_demo_seed.js`), and inspect the diff.
4. Commit the generator and the seed file together.
5. The seed must stay valid against the current `sql/migrations/`. A schema change may need a generator change in the same commit.

Quick health check after a reset, on `vera-demo`:

```sql
SELECT (SELECT COUNT(*) FROM organizations)        AS orgs,
       (SELECT COUNT(*) FROM auth.users)           AS auth_users,
       (SELECT COUNT(*) FROM memberships)          AS memberships,
       (SELECT COUNT(*) FROM periods)              AS periods,
       (SELECT COUNT(*) FROM projects)             AS projects,
       (SELECT COUNT(*) FROM jurors)               AS jurors,
       (SELECT COUNT(*) FROM score_sheets)         AS score_sheets,
       (SELECT COUNT(*) FROM audit_logs)           AS audit_rows,
       (SELECT COUNT(*) FROM entry_tokens
        WHERE is_revoked = false AND expires_at > NOW()) AS active_tokens;
```

Every count should be non-zero. Then `/demo` should reach the admin dashboard within a few seconds, `/demo/eval?t=<VITE_DEMO_ENTRY_TOKEN>` should show the jury gate, and the demo Audit Log page should show recent activity. The jury gate opening does not prove that a real entry token is valid. The active-token count in the query above is the check for that. If any check fails, use [§16.3](#163-demo-seed-broken).

### 15.2 Backup and recovery

Read this before an incident, not during one. VERA has these backup tiers:

| Tier | Trigger | Scope | Storage |
| --- | --- | --- | --- |
| Application backup | pg_cron job `auto-backup-daily` calls the `auto-backup` function | Per active tenant, JSON | Supabase Storage bucket `backups`, metadata in `platform_backups` |
| Manual or snapshot backup | An admin, from the backups drawer on the Export page ([src/admin/features/export/ExportPage.jsx](../src/admin/features/export/ExportPage.jsx)) | Same scope, JSON or xlsx | Same |
| `pg_dump` | [.github/workflows/db-backup.yml](../.github/workflows/db-backup.yml), on its cron schedule and on demand | The `public` schema of the database in `DATABASE_URL`, without owners or grants. No `auth` schema, so no Auth users | GitHub Actions artifact |
| Supabase platform backup | Supabase, per plan | Whole database | Supabase-managed |

**Application backup.** The backup schedule is one platform-wide cron expression in `platform_settings.backup_cron_expr`. A super-admin changes it through `rpc_admin_set_backup_schedule`, which reschedules `auto-backup-daily`. The cron job calls the function with an `X-Cron-Secret` header (§13.3). For each active organization, [supabase/functions/auto-backup/index.ts](../supabase/functions/auto-backup/index.ts) writes one JSON file with the tenant's periods, projects, jurors, score sheets and only its most recent audit rows (the limit is in the function). Each score sheet is flattened to one value per criterion key. It then calls `rpc_backup_register`, which inserts the `platform_backups` row and writes `backup.created`. Manual backups are built in the browser by [src/shared/api/admin/backups.js](../src/shared/api/admin/backups.js) and registered through the same RPC. The full audit trail, `auth.users`, `memberships` and cross-tenant framework tables are not in application backups. Only the Supabase platform backup holds all of them; the `pg_dump` artifact holds the `public` tables but not `auth.users`.

An application backup cannot rebuild a period exactly. It does not hold `period_criteria`, `period_outcomes` or `period_criterion_outcome_maps`, the `score_sheet_items` rows with their criterion ids, or `juror_period_auth` rows (PINs, sessions, final-submission stamps). It can restore periods, projects and jurors, and score values that are then re-keyed by hand.

A failed run appears only in the Edge Function logs. No `audit_logs` row or alert is written.

A JSON backup can be incomplete without any error. The function and the browser read projects and score sheets in single API requests, and the API returns at most a fixed number of rows per request. The local value is `max_rows` in [supabase/config.toml](../supabase/config.toml); a hosted project has its own API setting. Before you trust a JSON backup, count the projects and score sheets in the file and compare them with a count on the source database for that tenant. The row counts stored in `platform_backups` come from the same file, so they are not an independent check. If the counts differ, use a database backup.

Take a manual backup before a high-risk migration, before deleting or archiving a period, and before offboarding a tenant.

**Scenario 1: a tenant deleted a period by mistake.**

1. Find the `periods.delete` row in `audit_logs` for the affected `period_id`.
2. For a full recovery, take a database backup from before the deletion (the `pg_dump` artifact or a Supabase platform backup). Restore it into a separate environment, never over production.
3. There is no import RPC. A developer copies the period's rows from that environment with SQL, keeping ids and timestamps. Do it in one transaction, in this order:
   1. Insert the `periods` row with `is_locked = false` and `closed_at` NULL. The lock triggers in [003_helpers_and_triggers.sql](../sql/migrations/003_helpers_and_triggers.sql) reject criteria and project inserts into a locked period with `period_locked`.
   2. Insert the period snapshot tables (`period_criteria`, `period_outcomes`, `period_criterion_outcome_maps`), then `projects`, `jurors`, `juror_period_auth`, `score_sheets` and `score_sheet_items`.
   3. Last, set the period's original `is_locked`, `activated_at`, `snapshot_frozen_at` and `closed_at` values from the backup.
   4. Before commit, compare the row counts of every table with the backup copy.
4. If no such database backup exists, the newest application backup from before the deletion allows only a partial recovery (see above). First check its counts against the source, as described above. Rebuild the criteria by hand, then map the flattened scores to the new criterion ids.
5. Write an audit row that records the recovery, who approved it, and the source backup.

**Scenario 2: a schema regression broke score reads for one tenant.**

1. Check whether the problem is data or access. With the service role, count both `score_sheets` and `score_sheet_items` rows per period for the tenant. Compare both counts with a copy from before the incident: a database backup restored to a separate environment. A matching sheet count alone is not enough, because items can be missing while the sheets remain.
2. If rows are missing, the migration changed data. Revert the module change on both projects (§14.3) to stop further damage. Reverting does not bring rows back. Restore the missing rows from the pre-incident database backup, as in Scenario 1.
3. If rows are present but unreadable, it is an RLS or RPC regression, not data loss. Use [§16.2](#162-auth-outage).

**Scenario 3: the database is lost or corrupted.**

1. Stop trying to recover from inside the app. This is a Supabase platform incident.
2. Open a Supabase support ticket for the project and describe the incident.
3. Choose a restore point from before the incident with Supabase: a daily platform backup or a point-in-time restore, as the plan allows. It must cover both `auth` and `public`. The newest backup is the wrong choice if it was taken after the damage. The `pg_dump` artifact from [.github/workflows/db-backup.yml](../.github/workflows/db-backup.yml) is not a full fallback. It holds only the `public` schema, without grants, and no Auth users. Restoring it alone leaves no admin able to sign in.
4. After the restore, verify the schema without touching the restored database. Apply `001` through `010` to a separate scratch database and compare the two schemas. Do not run [sql/migrations/000_dev_teardown.sql](../sql/migrations/000_dev_teardown.sql) on the restored database: it drops every application table and is only for disposable dev/test databases, never prod or demo.
5. Compare the application backups in the `backups` bucket with the restored state. If one is newer than the restore point, it allows only a partial recovery of the newer rows, as in Scenario 1, step 4. Check its counts first, as described above. It cannot restore criteria snapshots or juror sessions.

A juror who lost a session mid-evaluation is a jury-day issue ([§16.1](#161-jury-day-incident)), not a backup case. A broken demo is [§16.3](#163-demo-seed-broken).

**Recovery objectives.** For a full period restore, the recovery point is the age of the newest database backup. The application-backup interval bounds only the partial recovery. Restore time has not been drilled. Before a high-stakes event, rehearse on `vera-demo`:

1. Confirm that the active connection is the `vera-demo` project, by the independent check in [§16.3](#163-demo-seed-broken), Step 1. The `/demo` path alone does not prove it.
2. Take a database backup of the demo project and a manual backup of a demo tenant. Check the manual backup's counts against the database, as described above.
3. Delete one of the tenant's periods on demo.
4. Restore it with the Scenario 1 procedure, from the database backup restored to a separate environment.
5. Check that the period, its criteria snapshot, projects, jurors, juror sessions, score sheets and score items return, and that `rpc_admin_verify_audit_chain` still passes for that tenant.
6. Record how long it took.

## 16. Runbooks

### 16.1 Jury-day incident

**Use when:** an evaluation session is in progress and something fails for jurors or for the admin watching it. The first 60 seconds matter: symptoms first, diagnosis later.

**Normal flow, for orientation.** The admin publishes the period, which locks its structure, and generates its entry token (`rpc_admin_generate_entry_token`). A period has one active token at a time. A juror opens `/eval?t=<token>`; `rpc_jury_validate_entry_token` checks it. The juror gives name and affiliation (`rpc_jury_authenticate`), sees a new PIN once or enters an existing one (`rpc_jury_verify_pin`), and scores projects. Scores save on blur, group change and `visibilitychange` through `rpc_jury_upsert_score`. Final submit calls `rpc_jury_finalize_submission`, which writes `evaluation.complete` and `data.score.submitted`. Admin pages refresh from realtime on `score_sheets`, `score_sheet_items`, `juror_period_auth` and `projects`. After the session the admin closes the period (`rpc_admin_close_period`), which stops score saves and revokes the token. The full period rules are in [Period lifecycle](#5-period-lifecycle).

**Triage in 60 seconds**

| Symptom | Most likely cause | First action |
| --- | --- | --- |
| One juror cannot enter `/eval` | Old or mistyped link, or the token expired or was revoked | Check the juror's link against the current token (Step 3a). A new token revokes the link for everyone, so generate one only if the current token is expired or compromised, and then share it with every juror |
| All jurors cannot enter `/eval` | DNS / Vercel / Supabase outage | Check `https://status.supabase.com` and Vercel dashboard |
| Juror reports score did not save | `visibilitychange` save failed; tab was backgrounded | Ask the juror not to refresh: a reload loads scores from the database and drops unsaved numbers on screen. Keep the values on screen (note them down), retry the save by leaving a score field or moving to another project, and check the Network panel for `rpc_jury_upsert_score` (Step 3c) |
| Admin dashboard shows stale data | Realtime subscription dropped | Refresh page; if persistent, check Supabase Realtime status |
| Admin sees "permission_denied" | Tenant membership lost / JWT expired | Sign out and sign back in |
| Cross-tenant data appears | RLS regression | Stop the session; this is a security incident, not a UX bug |

**Step 1: Confirm the blast radius.** Before deep diagnosis, know who is affected:

```sql
-- How many jurors of the affected period saved a score in the last 30 minutes?
-- (run via the Supabase MCP SQL tool)
SELECT COUNT(DISTINCT juror_id)
FROM   score_sheets
WHERE  period_id = '<period-id>'
  AND  updated_at > NOW() - INTERVAL '30 minutes';
```

Compare the count with the number of jurors who should be scoring right now. A low count means something only while jurors are expected to be active. Also reproduce one failing request and read its error in the browser Network panel. If the count matches the expected activity and only one juror reports trouble, it is a single-juror incident. If it is zero while jurors are actively scoring, the platform side is broken.

**Step 2: Check Supabase health**, in order:

1. **Supabase status page**: `https://status.supabase.com`. If anything is red, the issue is upstream and there is no fix from the app side.
2. **Postgres logs** (Supabase MCP `get_logs`, service `postgres`). Common patterns:
   - `permission denied for table jurors`: RLS misfire; see [Multi-tenancy and auth](#3-multi-tenancy-and-auth).
   - `min(uuid) does not exist` and similar function-not-found errors: the migration did not fully apply; check `pg_proc` for the missing function.
3. **Edge Function logs** (Supabase MCP `get_logs`, service `edge-function`):
   - `execution_time_ms ≈ 0`: Kong rejected the request before the function ran. See [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email).
   - `execution_time_ms > 50ms` with a 5xx: function-internal error; the stack trace is in the log body.

**Step 3a: Juror cannot enter `/eval`.** Symptom: the juror sees an "expired token" or "invalid token" banner. Never paste a live token from a juror's link into SQL, chat or a ticket. Inspect the period's token records instead, as an authorized admin, by period id:

```sql
SELECT id, period_id, created_at, expires_at, is_revoked, revoked_at, last_used_at
FROM   entry_tokens
WHERE  period_id = '<period-id>'
ORDER  BY created_at DESC;
```

Select only these columns; do not select the token columns. Note the `id` of the token record you are checking and refer to it by that id. Compare the juror's link with the current link in Entry Control by eye, without copying it anywhere.

The newest row is normally the period's current token. A period has one active token at a time.

- The newest row has `expires_at < NOW()`: the token expired. Generate a new one from Entry Control and share the new link with every juror.
- The newest row has `is_revoked = true`: it was revoked. Generating a newer token and closing the period both revoke a token. Check the audit log for `security.entry_token.revoked` or `token.revoke` to see who revoked it.
- The newest row is active, but the juror's link differs from the current link in Entry Control: the juror holds an old link. Give them the current one.
- No rows: the period has no token yet, the period id is wrong, or you are on the wrong project (production versus demo).

**Step 3b: Juror enters but the PIN page rejects.** Symptom: the juror enters a PIN and gets "PIN incorrect" repeatedly.

```sql
SELECT j.id AS juror_id, j.organization_id, j.juror_name, j.affiliation,
       a.failed_attempts, a.locked_until, a.is_blocked
FROM   juror_period_auth a
JOIN   jurors j ON j.id = a.juror_id
WHERE  a.period_id = '<period-id>'
  AND  j.juror_name ILIKE '<reported-name>';
```

Before any PIN reset, confirm three things: the period, the period's organization, and the `juror_id` of the person in front of you. Match the affiliation too, not the name alone. If more than one juror record has the same name and affiliation, a correct PIN can still be rejected. To check for that, a super-admin counts the `jurors` rows whose name and affiliation match, ignoring case and surrounding spaces, without a period or organization filter. If there is more than one, a PIN reset does not help; escalate to a developer with the `juror_id` values.

- `locked_until > NOW()`: the juror hit the attempt limit set in `security_policy` (see `rpc_jury_verify_pin` in [sql/migrations/005_rpcs_jury.sql](../sql/migrations/005_rpcs_jury.sql)). The admin unlocks and resets the PIN on the PIN-blocking page ([src/admin/features/pin-blocking/PinBlockingPage.jsx](../src/admin/features/pin-blocking/PinBlockingPage.jsx)). Audit event: `juror.pin_unlocked_and_reset`.
- Not locked and still failing: the juror probably has the wrong PIN. Reset it and ask them to try again.

**Step 3c: Score did not save.** Symptom: the juror says they entered scores but the admin overview shows none.

1. Check `score_sheets` for that juror and period. Every save also leaves a trigger row (`score_sheets.insert` or `score_sheets.update`) in the audit log; after final submit, filter by `action = data.score.submitted` and the juror's `actor_name`.
2. If rows exist but the admin overview does not show them, the admin's realtime subscription dropped. Refresh.
3. If no rows exist, the save path failed. Common causes:
   - The tab was backgrounded long enough for the session to expire, so the `visibilitychange` save went to an expired session.
   - A network blip during `onBlur`. `lastWrittenRef` only deduplicates successful writes; a failed write needs a retry the juror does not see.

The fix in either case: first ask the juror not to refresh and to keep the values on screen. A reload loads scores from the database and drops numbers that were never saved. Retry the save by leaving a score field or moving to another project. If the session expired, note the values, sign in again with the PIN, and re-enter the missing scores. If the juror already submitted and the period is still open, an admin can grant edit mode (`rpc_juror_toggle_edit_mode`) for a limited time. Edit mode does not lift Close: a closed period rejects score saves even with an edit grant. To correct scores after Close, Reopen the period first (`rpc_admin_reopen_period_for_scoring`), grant edit mode if the juror already submitted, and Close it again when done.

**Step 3d: Admin sees cross-tenant data.** Symptom: a tenant admin sees jurors or projects from another tenant. **Stop the session immediately.** This is a security incident.

1. Sign out the affected admin (revoke their session if needed).
2. Run the RLS pgTAP files in `sql/tests/rls/` against the live database through the Supabase MCP SQL tool. Each file rolls back; see [sql/tests/RUNNING.md](../sql/tests/RUNNING.md).
3. Check the latest change to [sql/migrations/004_rls.sql](../sql/migrations/004_rls.sql) for a policy regression.
4. If any policy is missing or weakened, revert the policy in [sql/migrations/004_rls.sql](../sql/migrations/004_rls.sql), re-apply it to both projects, and re-run the suite to confirm.

Cross-tenant reads write no `audit_logs` rows; RLS denies or leaks them silently in SQL. The signal is visual. Record the incident in the post-mortem.

**Step 4: Communications.** If the incident affects more than one juror at the venue:

1. **Pause the session.** Tell the room "we have a 5-minute pause".
2. **Brief the tenant admin** on the issue and the ETA.
3. **Do not push fixes mid-session** unless they are configuration-only (PIN reset, edit-mode grant, or a new entry token that is then shared with every juror). Code deploys mid-session are prohibited; defer them until after the event.

**Post-incident**

1. Write a one-page post-mortem: what happened, who was affected, the root cause, and what would prevent recurrence. Link it from the relevant issue.
2. If the incident exposed a logging gap, extend audit coverage (§9).
3. Add a regression test. Every incident should produce one new pgTAP, unit or E2E test that would have caught it.

### 16.2 Auth outage

**Use when:** admins cannot sign in to `/admin`, or sign-in succeeds but the dashboard never loads (stuck on a spinner, redirected to `/register`, or stuck on the pending-review screen). Demo-only failures belong to [§16.3](#163-demo-seed-broken).

**Triage in 60 seconds**

| Symptom | Most likely cause | First action |
| --- | --- | --- |
| Login form rejects valid password | Auth user not confirmed, or rate-limited | Check `auth.users.email_confirmed_at`; check Auth logs for rate-limit hits |
| Login succeeds → redirected to `/register` | No active `memberships` row for the user | Check `memberships`; confirm with the organization which organization and role the user should have, then have the user request to join and an admin of that organization approve it (Layer 3) |
| Login succeeds → "Pending review" screen | No active membership, only a join request (`memberships.status = 'requested'`) | Confirm the request's organization and the user with that organization; an admin of that organization approves it in the app (`rpc_admin_approve_join_request`) |
| Login succeeds → long spinner or wrong screen | Session start or membership loading failed or stalled | Check the failing request in the Network panel and the Postgres logs (Layer 5) |
| All admins locked out simultaneously | Supabase Auth outage, or RLS regression on `memberships` | Check Supabase status; check [sql/migrations/004_rls.sql](../sql/migrations/004_rls.sql) against current DB |
| Google OAuth fails | OAuth callback URL drift, secret rotation, or first-time profile incomplete | Check Supabase Auth → Providers → Google; check `CompleteProfileScreen` flow |

**Step 1: Identify the failure layer.** Sign-in is a chain, and each link can fail on its own:

```text
1. User submits credentials
2. Supabase Auth validates → issues JWT
3. AuthProvider fetches profile + memberships
4. AdminRouteLayout decides which screen to render
5. Admin shell loads (admin-session-touch also fires; telemetry only)
6. Dashboard renders (RPC calls succeed)
```

Find the highest-numbered link that succeeded. The next one is the diagnosis target.

**Layer 2: Supabase Auth rejects credentials.** Check Supabase dashboard → Auth → Logs. Common causes:

- **Rate limit hit.** Many failed sign-ins from one IP. Supabase rate-limits aggressively. Wait 15 minutes or allow-list the IP.
- **Email not confirmed.** If `email_confirmed_at IS NULL`, the user must click the verification link first. An invite link confirms the email automatically; a self-registration needs the verification email.
- **Password actually wrong.** Use the password-reset flow.

The client writes `auth.admin.login.failure` with `{ email }` through `rpc_write_auth_failure_event`. That row is written by the client, not by Supabase Auth, so it does not prove that Auth rejected a request. Confirm a rejection in the Auth logs. The row has no organization id, so tenant admins do not see it on their Audit Log page. Review these rows as a super-admin.

**Layer 3: AuthProvider fetches memberships.** Check the browser console and Network panel.

- 200 OK but an empty result: the user has no membership and is sent to `/register` (the CompleteProfile flow). Do not add a membership based on the screen the user reached. First confirm with the organization which organization the user belongs to and which role they need. Then grant access through the normal path ([§3.4](#34-onboarding-paths)). A user who can already sign in has a confirmed Auth account, so an invitation is refused for them. They request to join the organization, and an admin of that organization approves the request in the app. An invitation fits only a person who has no confirmed account yet. Do not activate a request or insert a `memberships` row with direct SQL. The approval RPC checks the approver's authority and records the approval in the audit log; direct SQL does neither.
- 401 / 403: the JWT is invalid. Check Supabase Auth → Settings → JWT secret rotation. A rotated secret invalidates every session; users must sign in again.
- Network error: `VITE_SUPABASE_URL` may be wrong in the deployed build. Check the Vercel environment variables.

**Layer 4: AdminRouteLayout decision.** [src/layouts/AdminRouteLayout.jsx](../src/layouts/AdminRouteLayout.jsx) picks the screen from the auth state in [src/auth/shared/AuthProvider.jsx](../src/auth/shared/AuthProvider.jsx):

| Memberships | Screen |
| --- | --- |
| None | CompleteProfile (Google OAuth path) or `/register` |
| No active membership, a join request exists | PendingReviewScreen |
| At least one active membership | Admin shell |

If a known-good user sees the wrong screen, check the rows:

```sql
SELECT user_id, organization_id, role, status, grace_ends_at, created_at
FROM   memberships
WHERE  user_id = '<auth.uid()>';
```

**Layer 5: The admin shell does not load.** [AuthProvider.jsx](../src/auth/shared/AuthProvider.jsx) reads the session, then loads memberships and organizations through `getAdminBootstrap`. If that load fails or stalls, a safety timer in the provider releases the loading screen. The user can then land on a wrong gate, such as `/register`, or on an empty shell. Find the failing or slow request in the Network panel and read its error in the Postgres logs.

`admin-session-touch` is separate telemetry. The provider calls it to record session activity, catches any failure and continues, so it does not block loading. Its failures show only in the Edge Function logs (Supabase MCP `get_logs`, service `edge-function`):

- `execution_time_ms ≈ 0`: Kong pre-rejected an ES256 JWT. The function needs `verify_jwt = false` and in-function auth; see [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email).
- 5xx above about 50 ms: function-internal error; the stack trace is in the log body.

**Layer 6: Dashboard RPC calls fail.** Once the shell renders, single page RPCs can still fail:

- Permission errors such as `unauthorized`: read the Postgres error, then check the membership condition of the RPC that was called (see [SQL authorization helpers](#36-sql-authorization-helpers)). Usual causes: the membership was removed mid-session, or `memberships` RLS regressed. The error `email_verification_grace_expired` comes from `_assert_tenant_admin()`, the email-verification gate, not from a membership check.
- "function not found": a migration was partially applied. Match the name against [sql/migrations/006a_rpcs_admin.sql](../sql/migrations/006a_rpcs_admin.sql) and [sql/migrations/006b_rpcs_admin.sql](../sql/migrations/006b_rpcs_admin.sql) and confirm it exists in `pg_proc`.

**Step 3: All admins locked out at once.** If several admins report failures within minutes, the cause is platform-wide:

1. **Check Supabase status** at `https://status.supabase.com`. If it is red, wait it out.
2. **Check the latest migration.** If an RLS change to `memberships` shipped in the last hour, revert it on both projects.
3. **Check JWT secret rotation.** A recent rotation invalidates every session.
4. **Check the Vercel deploy log.** Did `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` change?
5. As a last resort, promote the previous known-good Vercel deployment from the deployments list.

**Google OAuth only.** If Google sign-in fails while email and password work:

1. Supabase dashboard → Auth → Providers → Google: the client ID and secret must match Google Cloud Console.
2. The redirect URL in Google Cloud Console must be `https://<project-ref>.supabase.co/auth/v1/callback` for that project.
3. A first-time Google user stuck on `CompleteProfileScreen` means profile completion fails. Check the Postgres logs for errors from `rpc_admin_create_org_and_membership`.

**After the outage**

1. Review the Audit Log page for the outage window as a super-admin. `auth.admin.login.failure` counts can spike during outages. These rows are written by the client, so compare them with the Auth logs for the same window.
2. Write a post-mortem and link it from the relevant issue.
3. If the incident exposed a blind spot, add logging or a check (§9, §15).

### 16.3 Demo seed broken

**Use when:** the demo (`/demo/*` routes, `vera-demo` project) shows missing data, login fails, or auto-login lands on an empty dashboard. A broken demo costs prospective tenants; fix it fast.

**Triage in 60 seconds**

| Symptom | Most likely cause | First action |
| --- | --- | --- |
| `/demo` auto-login fails | Demo admin credentials in env rotated; or `vera-demo` Auth user deleted | Verify `VITE_DEMO_ADMIN_EMAIL` / `VITE_DEMO_ADMIN_PASSWORD`; check the demo admin by its fixed UUID (Step 4) |
| Auto-login succeeds, dashboard empty | Last scheduled reset failed or was partial | Check the latest [demo-db-reset.yml](../.github/workflows/demo-db-reset.yml) run; re-run it (Step 3) |
| Demo entry token rejected at `/demo/eval` | Token expired, or the seed never created it | Validate a real token record first (Step 1); re-run the reset only after the target check in Step 3 |
| Demo data exists in `vera-prod` | Seed applied to prod (BAD) | Stop reading; go to "Worst case" below |

**Step 1: Confirm the environment.** Check that the failing URL really points at `vera-demo`.

- `/demo/...` is meant to use the demo project and `/admin` the production project. The path alone does not prove it. If the demo URL or key is missing from the build, `/demo` routes use the default connection ([src/shared/lib/supabaseClient.js](../src/shared/lib/supabaseClient.js)).
- In the Network panel, read the Supabase host that the `/demo/*` page calls. Compare it with the project URL that the Supabase dashboard or the Supabase MCP server shows for `vera-demo`. Do not compare it only with `VITE_DEMO_SUPABASE_URL`, which may itself be wrong. The host must not be the production project.
- Do this check before any destructive step on demo, such as a reset or a restore rehearsal.
- The demo jury screen can open through more than one kind of entry value. A working `/demo/eval` screen does not prove that a real entry token is valid. Note which value was used. Then check a real token record of the demo period in the demo project, as in [§16.1](#161-jury-day-incident), Step 3a. Reseed only if that record is missing, expired or revoked.

If `/admin` is broken, it is not a demo issue; use [§16.2](#162-auth-outage).

**Step 2: Check `vera-demo` project health.** With the Supabase MCP server, run `get_project` and `get_logs` (service `postgres`) for the demo project. A paused or unreachable project fails with a network error, not an empty dashboard. Restore the project before continuing.

**Step 3: Re-apply the demo seed.** The seed is applied by [.github/workflows/demo-db-reset.yml](../.github/workflows/demo-db-reset.yml), never by hand.

1. Open the latest run of the workflow. Read the seed-apply and post-seed smoke logs in its uploaded artifact.
2. If the generator changed, regenerate and commit both files first:

   ```bash
   node scripts/generate_demo_seed.js
   ```

   Inspect the diff of `sql/seeds/demo_seed.sql`, especially rows that reference deleted IDs.
3. Before any re-run, confirm that the `DEMO_DATABASE_URL` repository secret names the demo project. The workflow does not check its target. GitHub never shows a secret's value, so confirm it with whoever last set it, or set it again from the demo project's connection settings. The seed truncates the application tables, including `organizations`, `memberships`, `profiles`, scores and `audit_logs`. It deletes every Auth user except the demo super-admin and overwrites parts of `security_policy`. On the demo project this is the intended reset; on any other database it destroys data. Then re-run the workflow with "Run workflow" (`workflow_dispatch`).
4. Verify with the health query in [§15.1](#151-demo-environment). All counts should be above zero.

**Step 4: Verify the demo Auth user.** If auto-login still fails after a successful reset:

1. The seed gives the demo admin a fixed UUID, `demoAdminId` in [scripts/generate_demo_seed.js](../scripts/generate_demo_seed.js). The seed's profile and `memberships` rows point at that UUID. Look the user up by that UUID in the demo project's `auth.users`, not by email alone:

   ```sql
   SELECT id, email, email_confirmed_at, last_sign_in_at
   FROM   auth.users
   WHERE  id = '<demoAdminId from the generator>';
   ```

2. If the row exists, restore that account's password in the Supabase Auth dashboard to the value in the env files. Do not create a second user.
3. If the row is missing, do not re-create the user with the same email in the dashboard. A new user gets a new UUID that does not match the seed. Re-run the reset workflow (Step 3) instead, which inserts the user with the fixed UUID, and then set its password. If another user already holds the demo email under a different UUID, stop and ask the maintainer before the re-run, because the seed keeps users by email.
4. Make sure the user has its `memberships` row for that UUID: `role = 'super_admin'`, `organization_id` NULL, `status = 'active'` (the seed inserts it).
5. Visit `/demo` and expect the dashboard within a few seconds.

**Worst case: seed applied to prod.** If `vera-prod` shows demo organization names, demo project titles or synthetic jurors:

1. **Stop.** Run no more SQL.
2. Snapshot the affected tables in `vera-prod` with `pg_dump`.
3. Find the time window. Because the seed truncates `audit_logs`, the prod audit trail may be gone too; use Postgres logs and the external sink copy.
4. The seed truncates before inserting, so assume real tenant data was destroyed. The seed also deletes Auth users. Treat it as a data-loss incident.
5. Restore from a Supabase platform backup or point-in-time restore whose restore point is before the seed ran. It must cover both `auth` and `public`. Do not use the newest backup if it was taken after the incident. Which restore options exist depends on the Supabase plan; ask Supabase support if needed ([§15.2](#152-backup-and-recovery), Scenario 3).
6. The GitHub `pg_dump` artifact cannot recover this case alone. It holds only the `public` schema, without grants, so it has no Auth users and no one could sign in after restoring it alone. Use it only to cross-check `public` rows after the platform restore.
7. Write a post-mortem and link it from the relevant issue.

The rule that only the scheduled workflow applies the seed, and only to demo, exists to prevent this. If a process change made it possible, fixing that process is the real fix.

## 17. Known limitations

This section lists what VERA does not do, or does only partly. Each item is one of:

- **Out of scope:** a deliberate boundary.
- **Planned:** a known gap.
- **Operational gap:** works in practice but is not automated.

| Area | Item | Status | Note |
| --- | --- | --- | --- |
| Tenancy | Billing | Out of scope | Approved tenants use VERA free; no payment integration. |
| Tenancy | Portable tenant export | Operational gap | The application backup is VERA-specific JSON (§10.4). |
| Tenancy | Per-tenant region | Out of scope | One Supabase project per environment (§10.6). |
| Tenancy | Cross-tenant analytics for super-admins | Out of scope | `platform-metrics` gives high-level counts only. |
| Tenancy | Offboarding workflow | Planned | Deleting an organization works; an export-then-delete process is not codified. |
| Auth | Self-service super-admin elevation | Out of scope | Granted only by SQL (§14.1). |
| Auth | Juror self-service PIN recovery | Out of scope | Admins reset PINs on the PIN-blocking page. |
| Auth | MFA for admins | Planned | Password and Google OAuth only; no TOTP or WebAuthn. |
| Auth | Persistent juror accounts | Out of scope | Jurors enter with tokens; see [Multi-tenancy and auth](#3-multi-tenancy-and-auth). |
| Audit | Permission-denied events | Out of scope | Would flood the log (§9.8). |
| Audit | Automatic tenant chain verification | Operational gap | The sweep checks only the organization-less chain; tenant chains are checked on demand (§9.4). |
| Privacy | Full right to be forgotten | Planned | Erasure is a manual procedure (§10.3). |
| Privacy | Enforced retention policy | Operational gap | Retention is documented, not automated (§10.2). |
| Privacy | SOC 2, ISO 27001, FERPA | Out of scope / not evaluated | §10.7. |
| Backup | Restore from application backup | Planned | Restore is manual SQL (§15.2). |
| Backup | Backup integrity checks | Operational gap | Files are not read back. |
| Backup | Backup failure alerts | Operational gap | Failures appear only in function logs. |
| Backup | Expired backup cleanup | Operational gap | `expires_at` is set but nothing deletes expired files. |
| Backup | Restore-time drill | Operational gap | Never drilled (§15.2). |
| Backup | Cross-region replication | Out of scope | Single region. |
| Monitoring | APM (Sentry, Datadog) | Out of scope | Supabase logs, audit log and scheduled probes (§15). |
| Product | Indirect assessment data | Out of scope | VERA stores jury-scored (direct) assessment only. |
| Product | Project file attachments | Out of scope | Project metadata is text only. |
| Product | In-app messaging | Out of scope | No chat channel. |
| Product | Native mobile apps | Out of scope | Responsive web only. |
| Product | Automatic juror reminders | Operational gap | Admins send reminders by hand (`notify-juror`); nothing is scheduled. |

## 18. Glossary

**ABET.** US engineering accreditation body. One of the framework families in the demo seed.

**Affiliation.** A juror's institution and department as one free-text field. Part of juror identity. It plays no role in tenant scoping.

**Append-only.** Property of `audit_logs`: application roles may insert rows, but not update or delete them.

**Attainment rate.** For one outcome, the share of evaluations whose weighted, normalized score on the mapped criteria reaches a threshold. The selected-period view uses the framework threshold; the trend view uses a fixed one. See [6.4](#64-outcome-attainment).

**Both-projects rule.** Every SQL change and Edge Function deploy goes to vera-prod and vera-demo in the same step.

**Coverage type.** `direct` or `indirect` on a criterion→outcome mapping. Direct means the jury score is evidence for the outcome. Indirect means the outcome is only related.

**Criterion.** One scored dimension of a project, with a maximum score, a weight and rubric bands. Weights in a period must total 100 before publish.

**Demo environment.** The vera-demo Supabase project plus the `/demo/*` routes. `/demo` auto-logs in with fixed credentials from the VITE_DEMO_ environment variables. The data comes from `scripts/generate_demo_seed.js`.

**Drift sentinel.** A CI check that fails when code and its tests or generated artifacts diverge, for example `check:rls-tests`, `check:rpc-tests`, `check:db-types` or `check:edge-schema`.

**Edit mode.** An admin-granted window in which a juror who already submitted can change scores (`rpc_juror_toggle_edit_mode`).

**Entry token.** A revocable, expiring token bound to one period, shared as a URL or QR code. A period has one active token at a time. Its period fixes the tenant. Only its hash is used for verification.

**Framework.** A template of outcomes, criteria and mappings. A period selects one and keeps a frozen copy. See [6.1](#61-model).

**Grace window.** The period after self-serve sign-up (`memberships.grace_ends_at`) in which an unverified admin may work. After it, high-impact actions are blocked until the email is verified.

**Hash chain.** Each audit row's `row_hash` covers key fields plus the previous row's hash in the same organization. Editing a hashed field, or deleting a row that has later rows, breaks the chain (see [9.3](#93-hash-chain)).

**Kong.** The Supabase API gateway. It verifies JWTs before PostgREST and Edge Functions unless `verify_jwt = false`.

**Membership.** A `memberships` row linking a user to an organization with a role and a status (`active`, `invited`, `requested`). NULL `organization_id` marks a super-admin.

**MÜDEK.** Turkish engineering accreditation body (Mühendislik Eğitim Programları Değerlendirme ve Akreditasyon Derneği). A framework family in the demo seed.

**Outcome (programme outcome).** A capability a programme commits its graduates to. Outcomes are defined per framework and copied into each period.

**Owner.** The one org admin per organization with `is_owner = true`. Only the owner can remove admins, transfer ownership and toggle invite delegation.

**PIN.** A code issued to a juror on first entry and required to resume. Repeated failures lock the juror for a policy-defined cooldown.

**Revert to Draft.** Returning a Live or Closed period to Draft. It needs super-admin approval and deletes the period's score sheets.

**RLS (Row Level Security).** Postgres policies that filter rows per caller. VERA's main tenant-isolation mechanism.

**Rubric band.** One score level of a criterion, with a range, a label and a color. Stored in `rubric_bands` JSONB.

**Score sheet.** One juror's evaluation of one project (`score_sheets`), with per-criterion items in `score_sheet_items`.

**Security policy.** The single-row `security_policy` table: sign-in methods, entry-token TTL, PIN lockout and super-admin CC flags. Edited by super-admins.

**Snapshot migrations.** Each file in `sql/migrations/` states the final schema of its module, not a delta. Fix the module file itself.

**Super-admin.** Platform operator. Membership with NULL `organization_id` and `role = 'super_admin'`. Granted only by direct SQL.

**Tenant.** An organization. Tenant admins see only their own data.

**Unlock request.** A row in `unlock_requests` asking to revert a Live or Closed period to Draft, with a reason, until a super-admin approves or rejects it.

## Appendix A. Decision records

A decision record (ADR) explains why a cross-cutting decision was made and what would break if it were reversed. Write a new record when a change crosses subsystem boundaries (auth, routing, data layer, multi-tenancy), locks in a long-lived contract, or has a *why* that the code cannot show. Bug fixes, refactors and feature work need no record.

Records are numbered in order and appended at the end of this appendix. An accepted record is never edited in place: a changed decision gets a new record that supersedes the old one. Each record has Status, Date, Context, Decision, Consequences and Alternatives considered.

| ADR | Title | Status |
| --- | --- | --- |
| [0001](#adr-0001-pathname-based-environment-routing) | Pathname-based environment routing | Accepted |
| [0002](#adr-0002-no-client-side-data-caching) | No client-side data caching | Accepted |
| [0003](#adr-0003-jwt-based-admin-auth-with-legacy-v1-coexistence) | JWT-based admin auth with legacy v1 coexistence | Accepted |
| [0004](#adr-0004-jury-entry-via-single-use-entry-token) | Jury entry via single-use entry token | Accepted |
| [0005](#adr-0005-snapshot-based-database-migrations) | Snapshot-based database migrations | Accepted |

---

### ADR-0001: Pathname-based environment routing

**Status:** Accepted
**Date:** 2026-04-24
**Last reviewed:** 2026-04-28

#### Context

VERA runs in two Supabase environments: production (`vera-prod`) and demo
(`vera-demo`). The frontend must select the correct backend on every request,
across full-page navigations and JavaScript imports. Two viable mechanisms:

1. URL pathname — `/demo/*` routes target demo, everything else targets prod.
2. URL query parameter — `?demo=1` flag selects demo regardless of path.

The choice affects routing config, link sharing, OAuth redirects, deep-link
behavior, search-engine indexing, and how the Supabase client decides which
project to talk to.

#### Decision

**Environment is determined purely by URL pathname.** A request whose pathname
starts with `/demo/` resolves to the demo Supabase project; everything else
resolves to production. The resolution lives in
`src/shared/lib/environment.js` and propagates through a Proxy-based Supabase
client in `src/shared/lib/supabaseClient.js`.

Routing uses React Router v6 with `createBrowserRouter`. The `/demo/*` subtree
mirrors the prod route tree.

#### Consequences

**Positive**

- Sharing a link unambiguously shares the environment. A copied URL cannot
  silently lose the demo flag.
- Browser bookmarks, OAuth redirect URLs, and Vercel preview deployments work
  without query-param plumbing.
- The Supabase client can resolve its project at module-load time from the
  pathname, with no runtime flag-passing through hooks.
- SEO: prod and demo are entirely distinct URL spaces; no canonical-tag
  juggling.

**Negative**

- Adding a new prod-only or demo-only feature requires registering routes in
  both halves of the tree (or sharing a route component that reads
  `useLocation`).
- The `/demo/*` redirect from `/demo` to `/demo/admin` is hand-wired and must
  be kept in sync with the auto-login loader.

#### Alternatives considered

- **`?demo=1` query parameter.** Rejected because (a) any internal `<Link>`
  that omits the param silently downgrades to prod, (b) OAuth redirect URLs
  cannot reliably preserve query strings across providers, and (c) it forces
  every Supabase client lookup through a runtime context rather than a
  pathname read.
- **Subdomain routing (`demo.vera.app` vs `vera.app`).** Rejected because it
  doubles DNS, certificate, and Vercel project management overhead for a
  single demo environment.

#### Verification

How we know this decision is still in force:

- **Tests:**
  - [`src/shared/lib/__tests__/environment.test.js`](../src/shared/lib/__tests__/environment.test.js)
    — pathname → environment resolution, `/demo/*` matching, edge cases
    (trailing slash, query string ignored).
  - [`src/shared/lib/__tests__/supabaseClient.test.js`](../src/shared/lib/__tests__/supabaseClient.test.js)
    — Proxy client picks the right project based on resolved environment.
- **No audit signal.** Environment selection is not an auditable action; it
  is determined at request time and never recorded server-side. A regression
  here surfaces as wrong-data-on-page, not as an audit event.
- **Manual smoke:** open `/demo/admin` and `/admin` in two tabs; confirm the
  network panel shows the two different `*.supabase.co` hosts.

---

---

### ADR-0002: No client-side data caching

**Status:** Accepted (with one narrow exception — see Decision § "Per-period
Reviews memo")
**Date:** 2026-04-24
**Last reviewed:** 2026-05-03

#### Context

Jury evaluation days are live, high-stakes events. A juror finishing a project
expects the next juror's screen — and the admin's dashboard — to reflect the
new score within seconds. Late or stale data on the admin overview during a
running session is a credibility failure.

A cache layer (React Query, SWR, etc.) typically defers refetches until a
cache key invalidates, with revalidation strategies tuned for typical web
apps. Those strategies optimize for read-heavy, low-staleness-tolerance UI —
which is exactly the wrong shape for jury day.

#### Decision

**No client-side data caching layer.** Data is re-fetched on every tab switch,
mount, and admin-panel navigation. The Supabase client speaks to the server
on every request that needs fresh state.

This rule applies to scores, project status, jury progress, audit log, and
all admin panel views. It does **not** apply to:

- User preferences (theme, filter selections, sort order) — stored in
  `localStorage` and read locally without a server round-trip.
- Static configuration (criteria labels, MÜDEK mappings, band colors in
  `src/config.js`) — bundled with the build.
- Realtime subscriptions — `useAdminRealtime` keeps a live connection, which
  is push-based, not cached.
- **Per-period Reviews memo (narrow exception):** the Reviews "details" view
  in `src/admin/shared/useAdminData.js` keeps a module-level `Map` keyed by
  `(orgId, periodId)` so that switching between *already-loaded* periods
  inside a single Reviews session does not re-fetch every period from
  scratch. The cache entry is populated on first view of a period and
  invalidated explicitly by `useAdminRealtime` when score events for that
  period arrive. New periods always fetch; the Reviews surface itself
  re-fetches its sortedPeriods list on mount. This is the only data cache
  in the admin panel; no other surface (Overview, Rankings, Heatmap,
  Analytics, Audit) uses one.

#### Consequences

**Positive**

- Live evaluation days produce trustworthy data with no "ghost score" class
  of bug. The admin overview cannot show a juror's previous attempt while
  their next score is already in the database.
- The mental model is uniform: if you see something on the screen, the server
  saw it that recently.
- No cache-invalidation code paths to reason about during incident response.

**Negative**

- More database load than a cache-fronted equivalent. Mitigated by the small
  scale of a single tenant's jury session (~50 projects × ~10 jurors).
- The user perceives a brief load spinner on tab switches. Acceptable for
  this product; the alternative (silent staleness) is worse.

#### Alternatives considered

- **React Query with short stale time.** Rejected because tuning stale time
  to be "short enough for jury day" effectively disables the cache; the
  bookkeeping cost without the benefit.
- **Cache only static admin pages.** Rejected because every "static" admin
  page (Periods, Criteria, Outcomes) becomes destructive-capable mid-session,
  and a partial-cache rule is hard to enforce consistently across many pages.

#### Verification

How we know this decision is still in force:

- **Tests:**
  - `src/admin/__tests__/useAdminData.test.js` — score loading hook fetches
    on every mount; no stale cache layer.
  - [e2e/jury/resume.spec.ts](../e2e/jury/resume.spec.ts) — a juror's
    resume produces fresh server state.
  - [e2e/admin/periods-realtime.spec.ts](../e2e/admin/periods-realtime.spec.ts)
    — admin overview reflects realtime score writes.
- **Negative-presence check:** the project does not depend on `react-query`,
  `swr`, or any cache library. If `package.json` ever grows such a
  dependency, this ADR is being violated.
- **Scope of the Reviews exception:** the only legitimate `new Map()` cache
  in admin code is `detailsCache` in `src/admin/shared/useAdminData.js`. Any
  other module-level `Map`/`WeakMap` holding server data is a violation —
  inspect the diff and either invalidate via realtime or remove.
- **No audit signal.** Caching is a client-side absence; there is no event
  that fires when caching is correctly *not* happening. Detection is by
  inspection during incident review.

---

---

### ADR-0003: JWT-based admin auth with legacy v1 coexistence

**Status:** Accepted (v1 retirement complete)
**Date:** 2026-04-24
**Last reviewed:** 2026-05-03 — v1 password-based RPCs and the `rpc-proxy`
Edge Function that fronted them have been removed from the codebase. `p_secret`
no longer exists in any migration; `admin_legacy` table is gone. JWT is now
the sole admin auth path. The "coexistence" rationale below is preserved for
historical context.

#### Context

VERA originally shipped with a custom password-based admin login (referred to
internally as "v1"). That model used SQL functions (`rpc_admin_*` accepting a
shared admin password) and stored a derived token in browser storage. It was
single-tenant by assumption and predates the platform's multi-tenant design.

When the project moved to multi-tenancy, the auth model needed to support:

- Multiple distinct tenant admins, each scoped to their organization.
- Super-admins who can act across all tenants.
- Google OAuth for tenant administrators.
- Pending-review and complete-profile flows for new sign-ups.
- An attribution chain that lets every admin RPC verify the caller's identity
  and tenant scope.

A clean break from v1 to a Supabase Auth + JWT model would require migrating
every existing admin user and rewriting every legacy RPC simultaneously.

#### Decision

**Admin auth uses Supabase Auth + JWT for all new flows.** New admin RPCs are
named `rpc_admin_*` and call `_assert_tenant_admin()` to verify the caller's
JWT and tenant membership. Tenant scope comes from the `memberships` table:
super-admin has `organization_id IS NULL`; tenant-admin has a row pointing at
their organization.

Legacy v1 password RPCs were retained **for backward compatibility** during
the original migration window. As of 2026-05-03 they have been fully removed
from `sql/migrations/`; no `p_secret`-style admin function remains. The
`rpc-proxy` Edge Function that wrapped them has likewise been deleted.

#### Consequences

**Positive**

- Tenant isolation is enforced at the SQL layer via JWT claim verification,
  not by client trust.
- Standard Supabase tooling (RLS policies, JWT helpers, Auth UI) becomes
  available.
- Google OAuth integration uses the platform's first-class flow rather than a
  custom layer.

**Negative**

- Two parallel auth systems coexist; a developer must know which RPC family
  to call from a given page. New code uses the JWT family; legacy maintenance
  occasionally still touches v1.
- The v1 RPCs cannot be removed until every legacy user has migrated, which
  is not yet scheduled.
- Edge functions face a Kong JWT gate that rejects ES256 tokens in some
  Supabase project configurations — see
  [Edge Functions, webhooks and email](#7-edge-functions-webhooks-and-email).

#### Alternatives considered

- **Big-bang migration to JWT.** Rejected because the v1 user pool predates
  email-verified Supabase Auth identities and migrating would force every
  admin to reset their credentials in a single step, on a live tenant.
- **Custom JWT-like layer instead of Supabase Auth.** Rejected because it
  reintroduces the v1 problem — every audit, OAuth integration, and RLS
  helper would need its own implementation.

#### Verification

How we know this decision is still in force:

- **Audit events** (defined in `src/admin/utils/auditUtils.js`, persisted to
  `audit_logs`):
  - `auth.admin.login.success` — admin signed in (records sign-in method).
  - `auth.admin.login.failure` — failed sign-in attempt (records target
    email).
  - `auth.admin.password.changed` — password change recorded.
  - `application.submitted` / `application.approved` /
    `application.rejected` — tenant onboarding decisions.
  - Cross-tenant access attempts produce no event because RLS denies them at
    the SQL layer; the absence of a row *is* the signal.
- **Tests:**
  - [`src/auth/shared/__tests__/AuthProvider.test.jsx`](../src/auth/shared/__tests__/AuthProvider.test.jsx)
    — email/password login, tenant membership resolution, super-admin path.
  - [`src/auth/shared/__tests__/AuthProvider.googleOAuth.test.jsx`](../src/auth/shared/__tests__/AuthProvider.googleOAuth.test.jsx)
    — Google OAuth flow + `CompleteProfileForm` for new users.
  - [`src/shared/api/__tests__/admin/auth.test.js`](../src/shared/api/__tests__/admin/auth.test.js)
    — admin RPC wrappers reject calls without a JWT.
  - [e2e/security/tenant-isolation.spec.ts](../e2e/security/tenant-isolation.spec.ts)
    — a tenant-admin cannot read another tenant's data via URL manipulation.
  - [sql/tests/rls/](../sql/tests/rls/) — pgTAP suite asserts every
    isolated table denies cross-tenant SELECT to non-super-admins
    (`jurors_isolation.sql`, `org_applications_isolation.sql`, etc.).
- **Drift sentinels:** `npm run check:rls-tests`, `npm run check:rpc-tests`,
  `npm run check:db-types` — fail CI if RLS/RPC/type contracts drift.

---

---

### ADR-0004: Jury entry via single-use entry token

**Status:** Accepted
**Date:** 2026-04-24
**Last reviewed:** 2026-04-28

#### Context

Jurors are domain experts invited for a single evaluation event. They are not
admins of any tenant and they do not have persistent accounts in the platform.
Two entry models are possible:

1. **Persistent juror accounts.** Each juror registers, sets a password, and
   logs in for every event.
2. **Entry tokens.** The admin generates a short-lived token; the juror
   reaches the platform via a URL or QR code, identifies themselves with
   name + last 4 digits of national ID, and is bound to that session.

The product is used at a university running ~2 jury sessions per academic
year, with rotating panels of external evaluators. Most jurors evaluate once
and never return.

#### Decision

**Production jury entry is always via entry token.** The admin mints an entry
token (24-hour TTL by default, revocable at any time) bound to a specific
semester; the juror reaches `/eval`, presents the token, identifies
themselves, and the system resolves the tenant from the token's semester.

A juror's session is anchored by a server-issued session token persisted in
both `localStorage` and `sessionStorage` (per the dual-write rule in
[Storage policy](#8-storage-policy)) and validated on
every score write.

PIN reveal occurs on first visit; the juror sees the PIN once and is
expected to record it.

#### Consequences

**Positive**

- No persistent juror account management. Onboarding a new juror is a single
  admin action: mint a token and share a URL.
- Tokens are revocable and time-bounded. If a token leaks, the admin
  revokes it and the link goes dead within seconds.
- Tenant resolution is implicit and unforgeable — the token carries the
  semester (and therefore the tenant); the client cannot spoof it.
- The flow works on shared kiosk devices typical of a jury venue.

**Negative**

- A juror who has used the platform before still re-identifies on every
  event. The PIN model softens this but does not eliminate it.
- Forgotten PINs require admin intervention (PIN-blocking page) — there is
  no self-service recovery, by design.
- Browser storage is convenience-only; the server is always the source of
  truth for whether a session is valid.

#### Alternatives considered

- **Persistent juror accounts.** Rejected because the rotating-panel use
  case makes account management overhead disproportionate to value. Most
  jurors evaluate once.
- **Magic-link email per session.** Rejected because a non-trivial fraction
  of jurors arrive without checking email at the venue, and email delivery
  flake during a live session would be fatal.

#### Verification

How we know this decision is still in force:

- **Audit events:**
  - `token.generate` — admin minted an entry token (records target period).
  - `token.revoke` — admin revoked an entry token.
  - `security.entry_token.revoked` — bulk revoke (records count).
  - `data.juror.auth.created` — juror started authentication via token.
  - `data.score.submitted` — score sheet submitted (proves the token chain
    led to a valid evaluation).
  - `juror.pin_locked` — juror locked after PIN attempts (token still valid
    but session blocked).
- **Tests:**
  - [e2e/admin/entry-tokens.spec.ts](../e2e/admin/entry-tokens.spec.ts) —
    full token lifecycle: mint, copy URL, revoke, re-mint.
  - [e2e/jury/happy-path.spec.ts](../e2e/jury/happy-path.spec.ts) —
    juror enters via token, identifies, scores, completes.
  - [e2e/jury/expired-session.spec.ts](../e2e/jury/expired-session.spec.ts)
    — expired tokens reject access at `/eval`.
  - [e2e/jury/lock.spec.ts](../e2e/jury/lock.spec.ts) — locked semester
    tokens show lock banner with disabled inputs.
  - [e2e/perf/concurrent-jury.spec.ts](../e2e/perf/concurrent-jury.spec.ts)
    — concurrent jurors with distinct tokens do not collide.
- **Drift sentinels:** `npm run check:rls-tests` — token tables enforce
  per-organization scoping at the RLS layer.

---

---

### ADR-0005: Snapshot-based database migrations

**Status:** Accepted
**Date:** 2026-04-24
**Last reviewed:** 2026-04-28

#### Context

A typical SQL migration history accumulates one file per change ("incremental
patches"). Over months and years this produces hundreds of files. The
schema's *current* shape becomes hard to read — you must replay the entire
history mentally to know what a table looks like today.

VERA's schema went through such an incremental phase early in its life
(see `sql/migrations/archive/` — files 008–063). The cost of onboarding new
developers, debugging schema drift, and applying the suite to a fresh
database had become high.

#### Decision

**Migrations are organized as a snapshot of the final schema state, not as
historical patches.** The active suite is a fixed-size set of nine modules:

```
000_dev_teardown           — dev-only full reset
001_extensions             — Postgres extensions
002_tables                 — all tables, ENUMs, views, indexes (final state)
003_helpers_and_triggers   — helper functions, trigger functions
004_rls                    — all RLS policies
005_rpcs_jury              — jury RPCs
006a_rpcs_admin            — admin RPCs Part A
006b_rpcs_admin            — admin RPCs Part B
007_identity               — invites, sessions, invite flow
008_platform               — platform settings, maintenance, metrics, backups
009_audit                  — audit system
```

When the schema changes:

1. **Edit the relevant module in place** — no new patch file. Schema column →
   `002`; RLS change → `004`; admin RPC → `006a` or `006b`; etc.
2. **Backfills must be idempotent.** Use `UPDATE ... WHERE column IS NULL` so
   the migration can run repeatedly on a database that has already received
   it.
3. **Apply to both environments simultaneously.** Every change runs on
   `vera-prod` and `vera-demo` in the same step via the Supabase MCP server.
4. **Test from zero.** After any migration change, applying `000→010` to a
   fresh database must produce the intended schema.

A new migration file is created **only** when (a) a wholly new subsystem is
added (e.g., a billing module), (b) a forward-only change must enter
production history, or (c) a one-time data migration must run exactly once.

The `sql/seeds/demo_seed.sql` file is **never** pushed to any database from
CI or scripts. The project owner regenerates it via
`scripts/generate_demo_seed.js` and applies it manually to demo only.

#### Consequences

**Positive**

- A new developer reads `002_tables.sql` and sees the canonical table layout
  in one file, not reconstructed from 60+ patches.
- Schema drift between prod and demo is detectable by running the snapshot
  on a fresh DB and diffing against the live DB.
- Code review for schema changes shows the new shape, not just the delta.
- The pgTAP test suite can run against an ephemeral Postgres seeded purely
  from the active modules.

**Negative**

- "Edit the existing file" requires reviewers to look at the diff carefully,
  because the file's structure tells you less than a self-contained patch
  would.
- A genuinely once-only data migration must be carved out as a new file with
  clear comments — easy to overlook without discipline.
- The archive folder (`sql/migrations/archive/`) is retained for historical
  reference but is never applied to a fresh database; new developers can be
  confused about its role.

#### Alternatives considered

- **Continue with incremental patches.** Rejected because the cost
  trajectory was visibly bad: every additional patch made the next debugging
  session slower.
- **Schema-only snapshot, runtime data via seeds.** Rejected partially — the
  active modules contain RPCs and triggers, which are runtime behavior, not
  static data; lumping them into "data" loses the type safety of having them
  in versioned SQL.

#### Verification

How we know this decision is still in force:

- **Tests:**
  - [sql/tests/](../sql/tests/) — pgTAP suite runs against an ephemeral
    Postgres seeded purely from the snapshot modules. CI runs this on every
    PR; failure blocks merge.
  - [sql/tests/RUNNING.md](../sql/tests/RUNNING.md) — instructions for
    running the suite locally.
  - `sql/tests/rls/` — every isolated table has an RLS isolation pgTAP
    test (~15 files); all derived from the snapshot, not from history.
  - `sql/tests/rpcs/` — RPC contract tests run against the snapshot.
- **Drift sentinels:** `npm run check:db-types` — regenerates
  `db.generated.ts` from the live schema and fails if the committed file
  drifts. `npm run check:rls-tests`, `npm run check:rpc-tests` — verify
  every RLS-relevant table and admin RPC has a paired test.
- **Audit events:** schema changes themselves are not auditable from inside
  the application — they are deploy-time operations performed via the
  Supabase MCP server. The audit trail begins at the data layer (rows in
  the migrated tables); migration *history* lives in git, not in
  `audit_logs`.
- **Both-environments check:** `sql/README.md` + the migration policy
  require every change to land on `vera-prod` and `vera-demo` in the same
  step. There is no automated drift detector across the two projects yet —
  tracked as future work.

---
