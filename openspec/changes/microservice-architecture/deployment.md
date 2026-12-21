# Run the serving services

Each profile uses the same Next.js source and can be built and released independently. Use one Vercel project per profile and configure each environment separately. Match the serving region to the actual Supabase region.

| Profile | Required configuration |
|---|---|
| `web` | `BENCH_CATALOG_URL`, `BENCH_RECOMMENDATIONS_URL`, `BENCH_WEB_CATALOG_TOKEN`, `BENCH_WEB_RECOMMENDATIONS_TOKEN`, and the existing Redis quota credentials |
| `catalog` | `DATABASE_URL` with the reader role, `CATALOG_SNAPSHOT_LIST=1`, `CATALOG_CURSOR_SECRET`, `BENCH_WEB_CATALOG_TOKEN`, and `BENCH_RECOMMENDATIONS_CATALOG_TOKEN`. Configure Redis to enable catalog caching. |
| `recommendations` | `BENCH_CATALOG_URL`, `BENCH_WEB_RECOMMENDATIONS_TOKEN`, and `BENCH_RECOMMENDATIONS_CATALOG_TOKEN`. Set the three judge variables to enable automatic task matching. |

Generate three distinct random tokens and give each solely to its two endpoints. Use stable HTTPS service domains. For local development, the clients also accept HTTP on `127.0.0.1`. An unset `BENCH_SERVICE` runs the combined development profile.

Build with `npm run build`. Start the three profiles in separate terminals with `BENCH_SERVICE=catalog npm run start -- -p 3101`, `BENCH_SERVICE=recommendations npm run start -- -p 3102`, and `BENCH_SERVICE=web npm run start -- -p 3100`. Configure the loopback service addresses and tokens before starting them. Use deployment-specific environment files or process settings to limit the credentials each process receives.

## Promote

Deploy Catalog first, then Recommendations, then Web. Check each `/api/health` names its running profile. Verify Catalog rejects unauthenticated calls, each Catalog credential receives only its authorized operations, and Web still serves the original public paths with both dependencies configured. Run staging availability and load checks before switching traffic. Keep the previous combined Web deployment available as a rollback target until mixed-version checks pass.

The Deploy workflow creates split-service candidates. See the [release runbook](../../../scripts/release/README.md) for project configuration, verification, and production promotion. Apply the reviewed migration, publish approved data and verify the active release and generation before snapshot cutover.

## Validate evidence artifacts

Run `docker build -f jobs/evidence-pipeline/Dockerfile -t bench101-evidence .` from the repository root. `docker run --rm bench101-evidence` validates the bundled pilot without database credentials. Use the reviewed ingestion path for pilot writes and the restricted staging publisher to capture an approved snapshot.

Editorial snapshots for Skills and Coding currently live in `src/lib/server/library/publications.ts`. Add only approved entries with versioned upstream references and update the section's publication ID. These entries flow through the server-rendered list and detail components.
