# Bench 101 Supabase rollout plan

> Pilot rollout reference. Use the [master tracker](ALPHA_TRACKER.md) for current work and the [release runbook](scripts/release/README.md) for deployment.

## Current alpha cutover

The candidate includes the forward publication migration and staging publisher workflow. Provision the restricted Catalog reader and publisher login in the confirmed staging database. Apply reviewed SQL, capture and replay one approved publication, verify reader and anonymous API isolation where applicable, and exercise snapshot reads, Redis and rollback. The [publication and release gates](ALPHA_TRACKER.md#p2--publication-intake-and-catalog) track acceptance.

There is currently no `/admin` implementation in the candidate. The existing browser guard tests accept a 404, and live signed-in role checks require a future admin backend and test identities.

## Earlier pilot connection check

The workspace has a project URL, publishable key, both PostgreSQL DSNs, and Upstash settings. A read-only PostgreSQL probe with explicit host settings failed DNS resolution for both DSNs. Hosted Postgres, Data API, and Upstash verification remain open. The catalog pages, SQL and application test suites, and CI workflows are present in this checkout.

## Earlier pilot verification

- Corrected the migration and freshness commands to pass connection URIs explicitly to `psql`. Freshness checks now use fields available to the reader role.
- Verified 33 Drizzle tables and two views against the SQL. Local PostgreSQL-compatible checks passed for seed replay, schema constraints, and redistribution policies.
- Verified the Webpack production build, 28 web unit tests, 12 ingestion tests, and strict Python checks. Turbopack and Playwright could not bind ports in this environment.
- CI now publishes a fixture in its disposable database and requires that model detail links render. Hosted catalog data, admin identities, Redis, and CI runs remain unverified.

## 1. Verify the project and administrative connection

- In the intended Supabase project, confirm the project is running and compare the dashboard’s Project URL and publishable key with the local entries. Recheck DNS from the Mac. Repeat a read-only request against the Data API once resolution works. Distinguish a missing catalog relation before migration from a key or authorization error.
- Put the direct or session-pooler PostgreSQL DSN in `DATABASE_INTROSPECTION_URL`. Use the database credential, URL-encode reserved characters in the password, and use TLS. The publishable key serves the HTTPS API.
- Run the read-only `psql` preflight in [CODING_STANDARDS.md](CODING_STANDARDS.md). Confirm the target database, administrative identity, existing public catalog objects, and whether `bench_catalog_reader` already exists. Check existing auth schemas and tables for naming collisions.
- **Exit condition** — the intended project is identified, PostgreSQL accepts the administrative DSN, and the current schema state is recorded.

## 2. Apply and audit the database

- For a fresh catalog, apply the reviewed V4 SQL and seeds 01–03 in one transaction with `ON_ERROR_STOP=1`. For an existing catalog, compare against V4 and prepare a forward migration that preserves existing data and auth objects. Use `psql` for the reviewed SQL and Drizzle introspection for comparison.
- Run `tests/db/test_seed_idempotency.sql` on the fresh install. Verify exact counts and unchanged row fingerprints after the seed rerun. Expected examples include 37 models, 37 versions, 66 aliases, 18 metrics, and 9 benchmark versions.
- Run `tests/db/test_rls_redistribution.sql` with rollback-only fixtures. Check all six gates and both views under anonymous, authenticated, and reader roles. Verify restricted snapshots and their dependent rows, mixed-evidence summaries, staged runs, and unpublished models are hidden. Verify allowed fixtures are visible and writes are denied.
- **Exit condition** — migration and seed audit pass on the hosted database, with host-side counts and role-specific results recorded.

## 3. Verify the runtime connection and auth

- Provision or verify the `bench_catalog_reader` login and give it a separate password. Populate `DATABASE_URL` with the reader’s runtime pooler DSN. Confirm the connection actually runs as the read-only role with no `BYPASSRLS`, elevated memberships, or catalog write privileges.
- Exercise Drizzle against both public views with the runtime DSN. Test the catalog route with a bounded first page and a keyset cursor. Check for duplicate rows, readable errors, and expected cache headers.
- Locate the merged auth backend and identify its role source. Test `/admin` and each write endpoint as anonymous, signed-in non-admin, and admin. Verify access checks run server-side and denied writes leave database state untouched. An absent `/admin` route is a separate integration result.
- **Exit condition** — the actual app login and hosted RLS pass, and auth checks cover all three identities on the real routes.

## 4. Verify load controls and release

- Configure Upstash if distributed origin throttling and Redis caching are part of the deployment. Verify threshold, `429`, `Retry-After`, expiry, Redis cache hits and misses, and degraded behavior. Check CDN caching with repeated requests and confirm private or error responses remain uncacheable.
- Run `npm run typecheck`, `npm run lint`, and `npm run build` against the final checkout. Smoke-test the deployed headers and strict CSP.
- Publish only reviewed records with redistribution approval where applicable. Invalidate the relevant Redis and CDN entries when publishing or withdrawing data. If a release check fails, keep catalog publication disabled while correcting the issue.
- **Exit condition** — record a pass or fail for hosted SQL, seeds, role and RLS, admin access, app checks, caching, and deployment smoke tests.
