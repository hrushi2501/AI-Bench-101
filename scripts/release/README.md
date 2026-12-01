# Split-service release runbook

The Deploy workflow prepares staging after a successful main push CI run. To retry staging, dispatch Deploy on `main` with `target_env=staging`. Both paths verify the exact CI run and its `quality-gate` job. A stale commit, missing deployment configuration, or skipped check fails the gate.

## Configure runner and projects

Configure separate GitHub `staging` and `production` environments and three distinct Vercel projects in each. Production rejects project IDs already recorded in the verified staging release. Use GitHub environment branch restrictions and required production reviewers where available. Disable automatic Git promotions for the Vercel projects so Git pushes cannot bypass this workflow.

| Location | Configuration |
|---|---|
| GitHub environment variables | `VERCEL_ORG_ID`, `VERCEL_WEB_PROJECT_ID`, `VERCEL_CATALOG_PROJECT_ID`, `VERCEL_RECOMMENDATIONS_PROJECT_ID`, `SMOKE_MODEL_A`, `SMOKE_MODEL_B`. Production also requires `WEB_DOMAIN`, a bare host such as `bench.example.com`. |
| GitHub environment secrets | `VERCEL_TOKEN`, `DATABASE_INTROSPECTION_URL`, `DATABASE_URL`, `BENCH_WEB_CATALOG_TOKEN`, `BENCH_WEB_RECOMMENDATIONS_TOKEN`, `BENCH_RECOMMENDATIONS_CATALOG_TOKEN`. |
| Vercel projects | Configure the service-specific credentials in each project's Production environment, including `CATALOG_CURSOR_SECRET` (at least 32 random bytes) in Catalog only. Use the identical serving credentials and database target as the matching GitHub environment. Configure `BENCH_STAGING_LOAD_TOKEN` only on staging Web if executing the load gate. |

Both sets use Vercel's Production environment to create production-mode candidates. The workflow always uses `--skip-domain` and links services to exact deployment URLs. These URLs must be reachable from GitHub runners and the other services, with the app's bearer checks active. Keep each environment's tokens, database, and Redis isolated. [Vercel candidate deployment](https://vercel.com/docs/cli/deploy#skip-domain)

For projects that expose public catalog views through the Supabase Data API, set both `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` to check that the anonymous API cannot see restricted benchmark rows. The hosted SQL reader smoke is always required.

Provision the reviewed SQL schema and publish eligible evidence independently of application releases. The deploy gate reads the active PostgreSQL release and generation through the Catalog reader and binds staging quality to that identity. Configure staging Catalog Redis for the warm-cache load gate. Select two active models with comparable BFCL evidence for `SMOKE_MODEL_A` and `SMOKE_MODEL_B`. Start production with a healthy previous Web deployment mapped to `WEB_DOMAIN` in the same project so rollback is available. Retain prior dependency deployments until the rollback window closes.

## Verify and promote

1. Save the successful Deploy staging run ID and its `staging-release.json` artifact. Run Staging Quality for that candidate and retain the successful run ID. The manifest also records a judge-disabled Web and Recommendations pair from the same commit, pinned to the same Catalog.
2. Dispatch Deploy on the same `main` revision with `target_env=production`, supplying the staging run ID as `candidate_run_id` and the quality run as `verification_run_id`. The verifier confirms exact revision, workflow, status, run IDs, and candidate URL before the production job starts.
3. Production checks the rollback target and hosted reader, applies reviewed forward migrations, then checks the previous ingress again. It builds and tests environment-specific Catalog, Recommendations, and Web candidates from that exact verified source. Only the tested Web candidate is promoted. Its dependency URLs point to the checked candidates. Record all versions from `production-release.json`.
4. A failed post-promotion smoke reassigns the previous Web deployment when the alias still points to this release. Review failed runs for partial platform or migration changes. Application rollback preserves forward SQL. Keep migrations backward-compatible and publish or withdraw evidence through its own process.

Staging and production builds use their own environment configuration and share the source revision. The production Web artifact is promoted without rebuilding after its own checks. This initial workflow releases all three service profiles together. Hosted service promotion, role isolation, and rollback require a configured environment to verify.

## Schedule a staging publication

After applying the reviewed migration, provision the dedicated staging login
`bench_catalog_publisher_job` with membership in `bench_publication_publisher`.
Give it no direct table grants and no other role memberships. Store its
connection in the staging environment secret `BENCH_PUBLISHER_DATABASE_URL`.
Keep its credential separate from the reader and migration credentials.

Set the staging environment variable `BENCH_PUBLICATION_APPROVAL` to a reviewed
JSON object with `expected_generation` (0 for a fresh database), `batch_ids`
(the complete set of approved, published ingestion batch UUIDs for this
release), and `alias_ids` (the approved search alias UUIDs, or an empty array).
The weekly Publish Catalog workflow uses that exact approval on each run. An
empty variable leaves the schedule idle. Replaying the same approval returns
the original release ID. A different approval uses the current generation and
fails if another approval has already advanced it.
