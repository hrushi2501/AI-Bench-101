# P2 · Publication, intake and Catalog

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A04.1 | Data | Verify | — | [Forward migration](../../migrations/20261201_catalog_publications.sql) and [SQL regression suite](../../tests/db/test_catalog_publication.sql) cover model, alias and result capture on PGlite. Review the migration, verify native CI and compare staged pilot counts and IDs. |
| A04.2 | Data | Verify | A04.1 | The migration defines an execution-only publisher group. PGlite verifies capture and denies direct writes, rollback and withdrawal. Provision the staging login and verify hosted role and anonymous API isolation. |
| A04.3 | Data | Waiting | A04.1, A04.2 | Activate atomically with replay identity and generation compare. Test concurrent writers, failed writes, idempotent retry and immutable history on native Postgres. |
| A04.4 | Data | Waiting | A04.3 | Implement withdrawal and safe rollback. Test revoked sources cannot re-enter through old snapshots or legacy views. |
| A05.1 | Catalog | Verify | A04.1 | Snapshot mode pins summaries, lists, details, chart data and recommendation packets to PostgreSQL. PGlite verifies reviewed citations disappear on withdrawal. Run native split CI and rehearse Redis and pointer failure on staging. |
| A05.2 | Catalog | Verify | A05.1 | Snapshot list mode uses signed keysets bound to publication, generation and filters. Unit and SQL tests cover tampering, stale generation and alias search. Run split-browser pagination through a staging publication change. |
| A05.3 | Catalog + QA | Verify | A04.4, A05.1 | Snapshot list cache keys bind the PostgreSQL release and generation. Web emits no-store and the Catalog cache state. Staging load measures Redis hits and uncached searches. Rehearse warm-cache withdrawal and rollback. |
| A06.1 | Pipeline | Verify | — | [CI](../../.github/workflows/ci.yml) builds the image and runs it with no network and a read-only filesystem. The direct pilot validation passed. Capture the CI image-build and run result since the local Docker daemon is unavailable. |
| A06.2 | Pipeline | Verify | A02.2, A04.4, A06.1 | The scheduled staging adapter accepts an explicit batch and alias approval, logs its canonical key and release ID, and reuses the release on replay. Provision the login and run the workflow twice with one reviewed staging approval. |
