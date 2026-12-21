-- Run with psql and ON_ERROR_STOP=1 against a freshly seeded Bench schema.
BEGIN;

CREATE TEMP TABLE expected_seed_counts (relation text PRIMARY KEY, expected_count bigint NOT NULL);
INSERT INTO expected_seed_counts VALUES
    ('licenses', 12), ('modalities', 14), ('task_categories', 40), ('metrics', 19),
    ('providers', 17), ('model_capabilities', 6), ('models', 44), ('model_versions', 44),
    ('model_aliases', 92), ('population_cohorts', 4), ('population_cohort_members', 31),
    ('harnesses', 5), ('benchmarks', 7), ('benchmark_versions', 10),
    ('evaluation_protocols', 10), ('benchmark_task_map', 13), ('schema_migrations', 1),
    ('source_snapshots', 0), ('eval_runs', 0), ('benchmark_results', 0),
    ('model_deployment_prices', 0), ('task_fit_summaries', 0), ('task_fit_evidence', 0);

CREATE TEMP TABLE initial_seed_rows (relation text PRIMARY KEY, digest text, live_count bigint);
DO $$
DECLARE
    seed record;
BEGIN
    FOR seed IN SELECT * FROM expected_seed_counts LOOP
        EXECUTE format(
            'INSERT INTO initial_seed_rows SELECT %L, md5(string_agg(to_jsonb(t)::text, '''' ORDER BY to_jsonb(t)::text)), count(*) FROM public.%I AS t',
            seed.relation, seed.relation
        );
    END LOOP;
    IF EXISTS (SELECT 1 FROM initial_seed_rows JOIN expected_seed_counts USING (relation) WHERE live_count <> expected_count) THEN
        RAISE EXCEPTION 'Fresh seed counts differ from the audited counts';
    END IF;
END
$$;

\ir ../../seeds/01_seed_taxonomy_metrics.sql
\ir ../../seeds/02_seed_models_cohorts_aliases.sql
\ir ../../seeds/03_seed_benchmarks_protocols.sql

DO $$
DECLARE
    seed record;
    actual record;
BEGIN
    FOR seed IN SELECT * FROM initial_seed_rows LOOP
        EXECUTE format(
            'SELECT md5(string_agg(to_jsonb(t)::text, '''' ORDER BY to_jsonb(t)::text)) AS digest, count(*) AS live_count FROM public.%I AS t',
            seed.relation
        ) INTO actual;
        IF ROW(seed.digest, seed.live_count) IS DISTINCT FROM ROW(actual.digest, actual.live_count) THEN
            RAISE EXCEPTION 'Seed rerun changed %', seed.relation;
        END IF;
    END LOOP;
END
$$;

SELECT relation, live_count FROM initial_seed_rows ORDER BY relation;
ROLLBACK;
