## Deployment

Build the same Next.js source independently for each Vercel project. Set `BENCH_SERVICE` per project and deploy Catalog, Recommendations, then Web. Keep database access in Catalog and judge credentials in Recommendations. The release profile controls which public and internal endpoints respond.

## Serving

Web requests one Catalog operation for a list, summary, or detail. Recommendations requests one evidence packet for the shortlist. Catalog resolves candidates through the published view and uses the existing Postgres RLS policies. The single judge call can identify the task and reorder ties. Numeric order and citations come from the comparable cohort.

## Publication

Legacy reads use a runtime cache namespace over the published views. Snapshot mode resolves an active PostgreSQL release and generation from the reviewed publication migration. Verify hosted cutover, withdrawal and rollback through the release gates. Library editorial snapshots use independent IDs.
