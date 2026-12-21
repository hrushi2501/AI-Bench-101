#!/usr/bin/env bash
set -euo pipefail

migration_dsn=${DATABASE_INTROSPECTION_URL:?Missing migration connection}
reader_dsn=${DATABASE_URL:?Missing reader connection}
export PGCONNECT_TIMEOUT=10
command -v psql >/dev/null

admin() {
  psql --dbname="$migration_dsn" -X -q -A -t -v ON_ERROR_STOP=1 "$@"
}
reader() {
  psql --dbname="$reader_dsn" -X -q -A -t -v ON_ERROR_STOP=1 "$@"
}

if [[ "${1:-}" == --publication ]]; then
  reader -c "SELECT release_id::text || ':' || generation::text FROM bench_publication.active WHERE singleton AND release_id IS NOT NULL"
  exit
fi

# Hosted schemas and pilot publication are provisioned independently of app releases.
[[ "$(admin -c "SELECT to_regclass('public.schema_migrations') IS NOT NULL")" == t ]] || {
  echo 'Provision the reviewed database schema before an application release.' >&2
  exit 1
}
[[ "$(admin -c 'SELECT current_user')" != bench_catalog_reader ]] || {
  echo 'The migration and serving credentials must use separate roles.' >&2
  exit 1
}

verify_reader() {
  local result
  result=$(reader <<'SQL'
SELECT current_user || '|' ||
  (SELECT count(*) FROM public.source_snapshots WHERE redistribution_allowed = FALSE)::text || '|' ||
  (SELECT count(*) FROM public.public_leaderboard_results WHERE benchmark_version_slug LIKE 'livebench-2-%')::text || '|' ||
  has_table_privilege(current_user, 'public.benchmark_results', 'INSERT,UPDATE,DELETE,TRUNCATE')::text;
SQL
)
  [[ "$result" == 'bench_catalog_reader|0|0|false' ]] || {
    echo 'Hosted reader failed role, redistribution, or write-privilege verification.' >&2
    return 1
  }
}
verify_reader

shopt -s nullglob
migration_paths=(migrations/*.sql supabase/migrations/*.sql)
if (( ${#migration_paths[@]} )); then
  script=$(mktemp)
  trap 'rm -f "$script"' EXIT
  printf "%s\n" "SET LOCAL lock_timeout = '5s';" "SET LOCAL statement_timeout = '60s';" \
    "SELECT pg_advisory_xact_lock(31012801);" > "$script"
  declare -A versions
  while IFS= read -r file; do
    version=${file##*/}
    version=${version%.sql}
    [[ "$version" =~ ^[A-Za-z0-9_-]+$ && -z "${versions[$version]:-}" ]] || {
      echo 'Invalid or colliding migration version.' >&2
      exit 1
    }
    versions[$version]=1
    if grep -Eiq '^[[:space:]]*(begin[[:space:]]*;|start[[:space:]]+transaction|commit([[:space:]]|;)|rollback([[:space:]]|;)|\\)' "$file"; then
      echo "Migration $version must run inside the release transaction without psql commands." >&2
      exit 1
    fi
    cat >> "$script" <<SQL
SELECT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '$version') AS already_applied \gset
\if :already_applied
\else
\i $file
INSERT INTO public.schema_migrations (version, description) VALUES ('$version', 'Reviewed forward migration $version');
\endif
SQL
  done < <(printf '%s\n' "${migration_paths[@]}" | LC_ALL=C sort -t/ -k1,1 -k2,2 -k3,3)
  admin --single-transaction -f "$script" >&2
fi

verify_reader
[[ "$(reader <<'SQL'
SELECT NOT has_table_privilege(current_user, 'bench_publication.results', 'SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(current_user, 'bench_publication.active', 'INSERT,UPDATE,DELETE')
   AND NOT has_function_privilege(current_user, 'bench_publication.capture(text,bigint,uuid[],uuid[])', 'EXECUTE')
   AND has_table_privilege(current_user, 'bench_publication.active_results', 'SELECT')
   AND NOT has_schema_privilege('anon', 'bench_publication', 'USAGE')
   AND NOT has_schema_privilege('authenticated', 'bench_publication', 'USAGE');
SQL
)" == t ]] || {
  echo 'Hosted publication role isolation check failed.' >&2
  exit 1
}
admin -c 'SELECT version FROM public.schema_migrations ORDER BY version'
