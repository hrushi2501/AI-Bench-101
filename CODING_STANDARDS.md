# Bench 101 coding standards

## Request handling

- Validate URL queries, route params and JSON through `validate(schema, input)` at the HTTP boundary. Use `z.strictObject()` and give every input a length, range or allowlist. JSON writes accept up to 16 KiB by default. Validation failures use a generic 400 and `no-store`.
- Catalog pages accept limits from 1 to 50. The model cursor is the last returned model slug. Order by the same unique indexed column, use `gt(column, cursor)`, fetch one extra row and return a cursor only when a further page exists. Reject duplicate query parameters. Apply the same bounds to filters and chart ranges.
- Import `getDatabase()` only in server code. Use Drizzle query builders and explicit projections. Pass external values as builder arguments such as `eq(table.slug, slug)`. Map user-selectable sort orders to known column objects. Lint catches raw SQL imports, empty projections and offset pagination in application code.
- Verify the session and the server-controlled role on every admin read and mutation. Apply CSRF/origin protection to cookie-authenticated mutations. Always return `private, no-store` for user-specific responses. In this checkout the admin backend and its role tables are absent. Preserve its existing role source when integrating it and verify separate anonymous, signed-in non-admin and admin cases.

## PostgreSQL and publication

- Apply the reviewed SQL in `research/` with `psql -X -v ON_ERROR_STOP=1` over the private direct or session-pooler URL. Use Drizzle mappings for typed reads. Add a reviewed forward migration when an existing database already has catalog tables. Drizzle schema push is forbidden.
- Use the restricted `bench_catalog_reader` login with the transaction pooler for web queries. Keep `DATABASE_URL` and `DATABASE_INTROSPECTION_URL` separate and server-only. Use TLS with certificate verification where the connection is hosted. Keep prepared statements disabled for the transaction pooler. Use bounded projections and check plans for new hot queries.
- Verify each model and any exposed specs against primary evidence before changing `models.is_published`. Retain the source URL and version in the internal record. Review the source's redistribution and attribution terms before setting `source_snapshots.redistribution_allowed`. Promote results only through published ingestion batches. Reviews must cover every evidence row for a task-fit summary. The reader, Supabase anonymous role and authenticated role have no catalog write privileges.
- Keep raw artifacts, ingestion credentials and MongoDB in internal workflows. Preserve nulls for unresolved values. Treat parameter-count tiers as screening estimates until tested on the intended deployment.

## Rate limits, cache and headers

- Call `rateLimit(request, group)` before DB access. The catalog allows 60 origin requests per minute per trusted Vercel client IP. An atomic Redis counter sets its expiry in the same operation. The fallback is bounded and process-local. Outside Vercel, requests share an unknown-IP bucket until a trusted client-IP source is integrated. Enforce edge limits when deploying across multiple instances or exposing the Data API directly.
- Redis caches the default model page for five minutes and coalesces concurrent misses within each process. Use `publicationCacheKey(publicationId, resource)` and cache only bounded public query shapes. Keep optional or user-specific data out of shared caches.
- Public catalog JSON uses `public, s-maxage=300, stale-while-revalidate=3600`. Set `CATALOG_PUBLICATION_ID` to the reviewed release ID. Bump it when publishing changes. For immediate revocation, also purge the affected CDN URLs because cached responses can outlive database policy changes. Errors, rate limits and personalized responses use `no-store`.
- `next.config.ts` sets browser hardening headers and a static CSP for JSON endpoints. HTML uses a per-request script nonce in `src/proxy.ts` so Next.js hydration works with strict CSP. This makes HTML render on demand. Public JSON retains shared CDN caching.

## First installation and verification

Use a fresh catalog schema on the intended Supabase project. The schema can coexist with unrelated auth tables. Load the connection from your local private configuration and preserve `ON_ERROR_STOP=1`.

```sh
bench_admin_psql() {
  local bench_admin_dsn
  bench_admin_dsn=$(node -e '
    const fs = require("node:fs");
    const { parse } = require("dotenv");
    const variable = "DATABASE_INTROSPECTION_URL";
    const url = parse(fs.readFileSync(".env.local"))[variable];
    const example = parse(fs.readFileSync(".env.example"))[variable];
    if (!url || url === example || !new URL(url).password) {
      process.stderr.write("Set a usable DATABASE_INTROSPECTION_URL in .env.local.\n");
      process.exit(1);
    }
    process.stdout.write(url);
  ') || return
  PGCONNECT_TIMEOUT=10 psql --dbname="$bench_admin_dsn" -X -v ON_ERROR_STOP=1 "$@"
}

bench_admin_psql -c 'SELECT current_database(), current_user, current_setting($$server_version$$)'
bench_admin_psql --single-transaction \
  -f research/05-upgradable-db-schema.sql \
  -f seeds/01_seed_taxonomy_metrics.sql \
  -f seeds/02_seed_models_cohorts_aliases.sql \
  -f seeds/03_seed_benchmarks_protocols.sql
bench_admin_psql -f tests/db/test_seed_idempotency.sql
bench_admin_psql -f tests/db/test_rls_redistribution.sql
```

Supabase supplies `anon` and `authenticated`. On disposable vanilla Postgres, create both as `NOLOGIN` before applying the schema. The RLS test uses rollback-only fixtures for all six gated tables, including a mixed-evidence summary, staged run and unpublished model.

The schema creates `bench_catalog_reader` without a password. Use `\password bench_catalog_reader` in an interactive administrative `psql` session to set one, then configure the pooler URL privately as `DATABASE_URL`. Verify that this URL connects as `bench_catalog_reader`, fetches both public views, and has no elevated privileges. Run API smoke checks with actual Supabase anon and non-admin sessions before enabling public access.

```sh
npm run typecheck
npm run lint
npm run build
```
