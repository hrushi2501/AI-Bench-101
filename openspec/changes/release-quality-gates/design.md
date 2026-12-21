## Gates and ownership

GitHub CI owns fixture checks. Require the `quality-gate` check on main. The split-service job provisions disposable Postgres, starts Catalog, Recommendations, and Web separately, and injects a local judge and cache. The scheduled browser run also checks ranking mutations against a temporary copy.

| ID | Automated evidence | Remaining release check |
| --- | --- | --- |
| EVD-01 | SQL eligibility matrix and split-service public citation fixture | Hosted reader-role isolation |
| REC-01 | Vitest boundaries, cohort selection, and judge ordering | Held-out coverage by task |
| PUB-01 | Seed idempotency and actual Python pilot replay with a post-write failure | Atomic release pointer, withdrawal, and rollback |
| SVC-01 | Three-process credentials, timeout, and recovery | Mixed-version hosted smoke |
| UX-01 | Playwright browsing, shortlist retention, and keyboard citations | Expanded browser and field accessibility coverage |
| QUAL-01 | Score tests and staged collector | Reviewed held-out data and deterministic baseline |
| PERF-01 | k6 hit/miss budgets and deterministic recommendation load; live request latency in the collector | Cold starts, browser end-to-end latency, and mobile field vitals |

## Staging inputs

Set up the `staging-quality` GitHub environment. Add these variables and secrets.

- `BENCH_JUDGE_VERSION` records the version configured for the assisted candidate.
- `BENCH_STAGING_LOAD_TOKEN` is a secret used only with dedicated staging Web and the baseline deployment. Set matching server-only values and `BENCH_DEPLOY_ENV=staging` on those projects. Use `BENCH_DEPLOY_ENV=production` on the production projects.
- `BENCH_HELD_OUT_DATA` is JSON with `datasetId`, `publicationId`, and 30–100 `cases`. Each case contains `id`, `prompt`, `shortlist`, optional `task`, `expected`, `pickCount`, `acceptable` model slugs, and `eligibleEvidence` mapping model slugs to observation IDs. Include at least 20 rank and five abstention cases. Use explicit tasks for ranked cases to compare the same task against the deterministic baseline. Use reviewed, non-sensitive inputs only.
- `BENCH_LOAD_SEARCH_TERM` selects a representative nonempty published search for the uncached path.
- `BENCH_LOAD_RECOMMENDATION` is a fixture JSON request with `prompt`, `models`, and `task` that has comparable published evidence.

Run Staging quality on main with the successful staging Deploy run ID. The release creates a separate judge-disabled baseline from the same revision, using the same Catalog deployment. It verifies the candidate's commit, publication, and Web URL from the deployment artifact, then emits a promotion artifact after all checks pass. Hosted budget failures, missing inputs, bad provenance, quota throttling, and a missing expected cache state fail the run.

The release pipeline uses independent project configurations, and production promotion rebuilds the verified source with production settings. The deployment manifest binds quality checks to the active PostgreSQL publication and generation in snapshot mode. Hosted replay and rollback still need verification.
