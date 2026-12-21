# Bench 101 — Master Execution Plan (Data, UI, Test Suite & CI/CD)

> Historical pilot rollout below. Use the [master tracker](ALPHA_TRACKER.md) for current work and the [release runbook](scripts/release/README.md) for deployment.

## Current execution path

The catalog, model profiles, task recommendations and release workflows exist on the candidate branch. For alpha, use the reviewed SQL baseline and forward migrations, import eligible evidence, and publish an approved snapshot through the restricted staging publisher. Snapshot mode reads the active PostgreSQL release and generation. MongoDB remains optional, and the manual `CATALOG_PUBLICATION_ID` step below applies to legacy reads.

Require a green candidate PR, provision hosting, publish and replay the staging approval, then deploy the split candidate and its judge-disabled baseline. Bind the reviewed held-out cases to that publication. Sign off on recommendation quality, load, operations and rollback before production promotion. The master tracker records the checks and open gates.

This plan unifies the **Data Ingestion & UI Rollout** with the **Test Suite & CI/CD Quality Gates** (`research/09-test-suite-and-cicd-plan.md`) while adhering strictly to `AGENTS.md` and `CODING_STANDARDS.md`.

---

## Part A — Data Ingestion, Publication & Next.js UI Rollout

### Phase 1: Ingest Raw Evidence (MongoDB) & Evaluation Data (Supabase)
- **MongoDB (`bench101.raw_artifacts`)**:
  - Archive raw snapshot payloads from `pilot/public_pilot_records.json` (grouped by source: LMArena and BFCL v4) with SHA-256 checksums and timestamps, returning `raw_artifact_id`s.
- **Supabase Postgres**:
  - Insert `source_snapshots` (linking each `raw_artifact_id`; `redistribution_allowed = TRUE` for LMArena & BFCL v4, `FALSE` for LiveBench 2.0) and a `published` `ingestion_batches` record.
  - Insert `eval_runs` and `benchmark_results` for all 35 pilot records (preserving `ci_lower`, `ci_upper`, `sample_size`).
  - Insert `task_fit_summaries` and `task_fit_evidence` for the 17 pilot models (linking only redistributable evidence to public summaries).

### Phase 2: Review & Publish Catalog Models (Supabase)
- Set `models.is_published = TRUE` for verified, active models (starting with the 17 pilot models in `FRONTIER_COHORT` and `LOCAL_16GB_COHORT`).
- Verify via `DATABASE_URL` (`bench_catalog_reader`) that:
  - `public_models_catalog` returns the published models.
  - `public_leaderboard_results` returns LMArena & BFCL v4 results while LiveBench 2.0 remains hidden by RLS.

### Phase 3: Connect Next.js App Router UI (`src/app/`)
- **Home Page (`src/app/page.tsx`)**: Convert to a Server Component displaying live published counts (models, modalities, benchmarks) and modality navigation.
- **Model Directory (`src/app/models/page.tsx`)**: Render the live catalog from `public_models_catalog` with keyset pagination (`cursor` / `limit`), modality & provider filters, access type, and 16 GB RAM / lifecycle badges.
- **Model Detail (`src/app/models/[slug]/page.tsx`)**: Display verified benchmark scores (`public_leaderboard_results`), confidence intervals, sample sizes, evidence-backed `task_fit_summaries` (`best_supported`, `tradeoffs`, `limits`), and on-demand ECharts/uPlot charts.

### Phase 4: Cache & Publication Verification
- Bump `CATALOG_PUBLICATION_ID` in `.env.local` upon publishing changes.
- Verify `/api/catalog/models` populates Upstash Redis and serves live JSON with expected `Cache-Control` headers.

---

## Part B — Test Suite & CI/CD Quality Gates

*(Minimum dependencies, maximum leverage: `vitest` + `@playwright/test` in Node `devDependencies`, `pytest` for Python.)*

### Step 1: Database, Constraint & RLS SQL Tests (`tests/db/`)
- **`tests/db/test_schema_constraints.sql`**: Uses `DO $$ ... EXCEPTION ... $$` assertions to prove Postgres rejects `active_params_b > total_params_b`, negative prices, `ci_lower > ci_upper`, and duplicate `is_current = TRUE` rows.
- **`tests/db/test_rls_redistribution.sql`**: Inserts one `redistribution_allowed = TRUE` and one `redistribution_allowed = FALSE` snapshot + `eval_run` + `benchmark_result` + `task_fit_summary`, switches to `bench_catalog_reader`, and asserts `0` non-redistributable rows leak through any of the 6 RLS-gated tables or `public_leaderboard_results` (fixture coverage verified locally, hosted verification pending).
- **`scripts/check_drizzle_sync.mjs`**: Lightweight schema-drift check verifying every `pgTable(...)` in `drizzle/schema.ts` matches `research/05-upgradable-db-schema.sql`.

### Step 2: TypeScript Unit & Security Tests (`tests/unit/` + `vitest.config.mts`)
- Install `vitest` and add `"test:unit": "vitest run"` to `package.json`.
- Write concise, high-signal tests:
  - `tests/unit/db-role-guard.test.ts`: confirms `getDatabase()` throws on `postgres`, `service_role`, or `supabase_admin` URLs.
  - `tests/unit/validate.test.ts`: tests Zod query/body bounds (`limit <= 50`, slug regex, SQLi/XSS strings rejected with `400`).
  - `tests/unit/rate-limit.test.ts`: tests `429` + `Retry-After` behavior and graceful fallback when Upstash Redis env vars are unset.
  - `tests/unit/cache.test.ts`: tests `cachedQuery` read-through hit/miss and `publicationCacheKey` scoping.

### Step 3: Python Ingestion & Data-Integrity Tests (`ingest/tests/`)
- Write `pytest` tests covering:
  - `ingest/tests/test_coverage_engine.py`: exact alias matching (no prefix collisions) and protocol-isolated cohort coverage.
  - `ingest/tests/test_pilot_redistribution.py`: verifies `generate_pilot_outputs.py` excludes `redistribution_allowed: false` records (LiveBench 2.0) from public summaries and records quarantine limits.
  - `ingest/tests/test_seed_alias_sync.py`: verifies 100% of canonical keys in `ingest/model_aliases.json` exist in `seeds/02_seed_models_cohorts_aliases.sql` and all `>14.0B` local models are never tagged `Ideal`.

### Step 4: Playwright E2E Smoke & Auth Tests (`tests/e2e/` + `playwright.config.ts`)
- Install `@playwright/test` and add `"test:e2e": "playwright test"` to `package.json`.
- Write `tests/e2e/public-catalog.spec.ts` (`/`, `/models`, `/api/health`, security headers, `Cache-Control`, zero console/page errors) and `tests/e2e/auth-admin-guard.spec.ts` (`/admin` blocked/redirected for unauthenticated & non-admin users).

### Step 5: GitHub Actions CI/CD Workflows (`.github/workflows/`)
- **`ci.yml`** (every PR & push to `main`): 4 parallel jobs:
  1. `web-quality` (`typecheck`, `lint --max-warnings=0`, `test:unit`, `build`)
  2. `python-ingest` (`ruff`, `pyright`, `pytest`)
  3. `postgres-schema-rls` (`postgres:18` service running schema + seeds **twice** for idempotency + `tests/db/*.sql` + Drizzle sync check)
  4. `security-audit` (`gitleaks`, `npm audit --audit-level=high`, static check banning `service_role`/`DATABASE_URL` in `"use client"` files)
- **`e2e.yml`** (PR to `main` + nightly): Postgres 18 + seeds + Next.js `start` + Playwright E2E (upload traces only on failure).
- **`deploy.yml`**: Staging preview → protected `production` environment with forward-only `schema_migrations` apply, Redis cache bump, and `/api/health` smoke check.
- **`data-freshness.yml`** (weekly Monday cron): checks catalog URLs for dead links and flags upcoming deprecations/promo expirations within 14 days.

### Step 6: Verification Scorecard
- Run `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run build`, and `pytest ingest/tests/` locally, and output a Pass/Fail scorecard with any remaining items.

## Parallel delivery

See [Parallel research and engineering](research/10-parallel-development.md) for the ingestion and recommendation increments.
