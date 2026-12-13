<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/assets/vera_logo_dark.png">
    <img src="src/assets/vera_logo_white.png" alt="VERA" width="420">
  </picture>
</p>

<p align="center">
  <strong>Visual Evaluation, Reporting & Analytics</strong><br>
  <sub>Academic jury evaluation: from QR scan to accreditation report, with no paper and no spreadsheets.</sub>
</p>

<p align="center">
  <a href="https://vera-eval.app"><img src="https://img.shields.io/badge/vera--eval.app-0f172a?style=for-the-badge&logo=vercel&logoColor=white" alt="vera-eval.app"></a>
</p>

## Overview

VERA runs structured academic assessment: capstone juries, senior design reviews and other multi-juror scoring events. Jurors scan a QR code, enter a PIN and score projects against a configurable rubric on any device. Admins watch scores arrive live, review rankings and analytics as soon as scoring closes, and export accreditation-ready reports.

- **Fast jury entry:** QR code and PIN, with no account or install.
- **Live admin view:** scores appear as jurors write them.
- **Accreditation reporting:** per-period frameworks (MÜDEK, ABET or custom) drive the analytics.
- **Audit trail:** admin actions are logged in a tamper-evident hash chain.
- **Tenant isolation:** row-level security keeps each organization's data separate.

## Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="VERA architecture: React SPA reaches data through src/shared/api, then Supabase Auth, PL/pgSQL RPCs and Edge Functions on PostgreSQL with RLS" width="760">
</p>

React 18 + Vite on Vercel; Supabase (PostgreSQL, RLS, Realtime, Deno Edge Functions) as the backend. Data access goes through `src/shared/api/`; components do not query tables directly. The URL path picks the environment: `/demo/*` uses the demo database when it is configured, everything else uses production.

## Quick start

Requires Node.js 20+ and a Supabase project.

```bash
npm install
cp .env.local.example .env.local   # fill in the Supabase URL and anon key
```

Apply `sql/migrations/` in order in the Supabase SQL editor (skip `000_dev_teardown.sql` on an existing database). Then:

```bash
npm run dev          # localhost:5173
npm run build        # production build
npm test -- --run    # unit tests
npm run e2e          # Playwright E2E (needs .env.e2e.local)
```

## Documentation

Start at [docs/README.md](docs/README.md). It covers architecture, decisions (ADRs), deployment, operations and testing.

## License

VERA is proprietary. The source is publicly viewable, but use, redistribution and derivative works need a written license. See [LICENSE.md](LICENSE.md), [SECURITY.md](.github/SECURITY.md) and [CONTRIBUTING.md](.github/CONTRIBUTING.md).
