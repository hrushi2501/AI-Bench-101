# Bench 101 — Web application foundation

See the [Bench 101 master tracker](ALPHA_TRACKER.md) for owners, dependencies, and release gates.

Bench 101 serves an evidence-backed model catalog and task-based recommendations.

## Start

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. The initial pages intentionally show no unverified benchmark values. The app starts without database credentials.

## Architecture

- Next.js App Router and TypeScript serve Web, Catalog, and Recommendations runtime profiles. Use server components by default and Tailwind for styling.
- ECharts loads after the user opens a benchmark chart.
- Supabase PostgreSQL holds canonical data. The public models API queries a reviewed security-invoker view through the restricted Drizzle connection.
- Drizzle + postgres-js for typed server-side SQL and read models, with a separate least-privileged read-only runtime connection. Use a transaction pooler for serverless; prepared statements are disabled.
- MongoDB is optional raw evidence storage, never a dependency for ordinary catalog reads.
- Upstash Redis is optional. Use publication IDs in cache keys and bound request sizes. The cache is never authoritative.
- Python ingestion and benchmark selection remain independent of web requests.

## Database setup (SQL is the authority)

1. Follow [Coding standards](CODING_STANDARDS.md) for the atomic baseline install, seed rerun, RLS tests and runtime reader setup.
2. Apply the reviewed, versioned SQL migrations using your existing migration workflow.
3. Set `DATABASE_INTROSPECTION_URL` to a direct or session-pooler connection and run `npm run db:pull`. Review the generated schema before copying the relevant types to application code.
4. Set `DATABASE_URL` for `bench_catalog_reader`. For staging and production snapshot reads, publish through PostgreSQL and enable `CATALOG_SNAPSHOT_LIST` per the release runbook. `CATALOG_PUBLICATION_ID` is the legacy cache namespace.

Fill in the project-specific pooler host and use URL-encoded passwords in your private local configuration. Provision the restricted `bench_catalog_reader` runtime role before enabling database access; the administrative postgres account is reserved for local introspection. Do not commit credentials.

Do not use Drizzle push or generated migrations to overwrite the existing schema. SQL owns constraints, policies, indexes, seeds and publication procedures. Introspection is read-only.

## Verification

`npm run lint`, `npm run typecheck`, and `npm run build`. Health endpoint: `/api/health` (process liveness only).

## Vercel

Set the project root to the Bench repository root. Use Node 22+ and the environment variables above. Keep the app private until publication and evidence checks pass. No paid inference is required.

## Repository map

| Location | Responsibility |
| --- | --- |
| `src/app/`, `src/components/` | Public routes, UI and HTTP handlers |
| `src/lib/server/` | Catalog, recommendation, cache and transport implementations |
| `ingest/`, `jobs/`, `pilot/` | Python pipeline, job image and reproducible pilot inputs |
| `drizzle/`, `seeds/` | Typed SQL mappings and reviewed seed data |
| `tests/`, `scripts/`, `.github/workflows/` | Verification, release tooling and CI |
| `openspec/`, `ALPHA_TRACKER.md` | Behavior specifications and the master work queue |
| `research/` | Research agent workspace and reviewed SQL authority |

[Execution plan](EXECUTION_PLAN.md) and [Supabase rollout plan](SUPABASE_ROLLOUT_PLAN.md) preserve the original pilot and database rollout context. Use the alpha tracker for current sequencing and the release runbook for deployment.

## Development workflow

- Keep the web app, ingestion, pilot artifacts and research separate.
- Commit `package-lock.json` and run `npm ci` in CI.
- Check `npm run lint && npm run typecheck && npm run build` before merging.
- Use the project-specific agent skills for design, implementation and review.

## Split serving and libraries

See [the service deployment guide](openspec/changes/microservice-architecture/deployment.md) for runtime profiles, staging checks, and local rollback. The [Skills](openspec/changes/skills-library/proposal.md) and [Coding](openspec/changes/coding-library/proposal.md) changes own their editorial publication independently of model ranking.

The active research workspace and restricted pilot input are local-only. The repository includes the reviewed SQL baseline and the redistributable pilot fixture required by CI.
