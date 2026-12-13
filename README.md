<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/vera_logo_dark.png">
    <img src="public/vera_logo_white.png" alt="VERA" width="420">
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

VERA runs multi-juror academic assessment such as capstone juries. Jurors scan a QR code, enter a PIN and score projects against a rubric on any device. Admins see scores arrive live, review rankings and outcome analytics, and export accreditation reports. Each organization's data is isolated by row-level security, and admin actions go into a hash-chained audit log.

## Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="VERA architecture: React SPA reaches data through src/shared/api, then Supabase Auth, PL/pgSQL RPCs and Edge Functions on PostgreSQL with RLS" width="760">
</p>

A React + Vite single-page app on Vercel, with Supabase (PostgreSQL, RLS, Realtime, Edge Functions) as the backend. Components reach data only through `src/shared/api/`.

## Quick start

```bash
npm install
cp .env.local.example .env.local   # add the Supabase URL and anon key
npm run dev
```

Build the database from [sql/](sql/README.md). Other commands: `npm run build`, `npm test -- --run`, `npm run e2e` (needs `.env.e2e.local`).

## Documentation

- [docs/DESIGN.md](docs/DESIGN.md): architecture, security, decisions, testing, deployment and operations.
- [docs/USER-GUIDE.md](docs/USER-GUIDE.md): admin and juror walkthrough.

## License

VERA is proprietary. The source is publicly viewable, but use, redistribution and derivative works need a written license. See [LICENSE.md](LICENSE.md), [SECURITY.md](SECURITY.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
