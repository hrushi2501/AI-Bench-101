-- Run as the migration owner after seeds 01–03. Fixtures roll back on success.
BEGIN;

-- On PostgreSQL 16+, a non-superuser role creator may have ADMIN without SET.
-- This temporary membership exists only inside the fixture transaction.
DO $$
BEGIN
    IF current_setting('server_version_num')::integer >= 160000
       AND NOT pg_has_role(current_user, 'bench_catalog_reader', 'SET') THEN
        EXECUTE format('GRANT bench_catalog_reader TO %I WITH SET TRUE, INHERIT FALSE', current_user);
    END IF;
END
$$;

UPDATE models SET is_published = (slug = 'gpt-5-4') WHERE slug IN ('gpt-5-4', 'claude-opus-4-5');
INSERT INTO source_snapshots
    (id, source_slug, source_url, license_slug, redistribution_allowed, attribution_text, sha256_checksum, raw_artifact_id)
VALUES
    ('be010000-0000-4000-8000-000000000001', 'bench-qa-public', 'https://example.invalid', 'CC0-1.0', true, 'Test fixture', 'qa-public', 'qa-private-id'),
    ('be010000-0000-4000-8000-000000000002', 'bench-qa-livebench-2-0', 'https://example.invalid', 'Proprietary', false, 'Test fixture', 'qa-restricted', NULL);
INSERT INTO ingestion_batches (id, idempotency_key, pipeline_name, pipeline_version, status)
VALUES
    ('be020000-0000-4000-8000-000000000001', 'bench-qa-published', 'qa', '1', 'published'),
    ('be020000-0000-4000-8000-000000000002', 'bench-qa-staged', 'qa', '1', 'staged');
INSERT INTO eval_runs (id, protocol_id, model_version_id, snapshot_id, batch_id, evaluated_at)
SELECT ('be030000-0000-4000-8000-00000000000' || fixture)::uuid, ep.id, mv.id,
       ('be010000-0000-4000-8000-00000000000' || CASE WHEN fixture = 2 THEN 2 ELSE 1 END)::uuid,
       ('be020000-0000-4000-8000-00000000000' || CASE WHEN fixture = 3 THEN 2 ELSE 1 END)::uuid,
       current_date
FROM generate_series(1, 3) fixture
CROSS JOIN model_versions mv CROSS JOIN evaluation_protocols ep
WHERE mv.slug = 'gpt-5.4'
    AND ep.slug = CASE WHEN fixture = 2 THEN 'livebench-2-0-highest-effort-2026-11-06'
                       ELSE 'epoch-eci-beta-irt-2026-11' END;
INSERT INTO benchmark_results (id, eval_run_id, metric_id, metric_value)
SELECT ('be040000-0000-4000-8000-00000000000' || fixture)::uuid,
       ('be030000-0000-4000-8000-00000000000' || fixture)::uuid, m.id, 42
FROM generate_series(1, 3) fixture CROSS JOIN metrics m
WHERE m.slug = CASE WHEN fixture = 2 THEN 'livebench_2_weighted_v2026_11'
                    ELSE 'epoch_eci_beta_irt_v2026_11' END;
INSERT INTO model_deployments (id, model_version_id, host_provider_id, endpoint_slug, deployment_type)
SELECT 'be050000-0000-4000-8000-000000000001', mv.id, p.id, 'bench-qa', 'serverless_api'
FROM model_versions mv CROSS JOIN providers p WHERE mv.slug = 'gpt-5.4' AND p.slug = 'openai';
INSERT INTO model_deployment_prices (id, deployment_id, snapshot_id, input_price_per_1m_usd, is_current)
VALUES
    ('be060000-0000-4000-8000-000000000001', 'be050000-0000-4000-8000-000000000001', 'be010000-0000-4000-8000-000000000001', 1, true),
    ('be060000-0000-4000-8000-000000000002', 'be050000-0000-4000-8000-000000000001', 'be010000-0000-4000-8000-000000000002', 2, false),
    ('be060000-0000-4000-8000-000000000003', 'be050000-0000-4000-8000-000000000001', NULL, 3, false);
INSERT INTO task_fit_summaries
    (id, model_version_id, task_category_id, batch_id, best_supported_summary, tradeoffs_summary, limits_summary, confidence_level, reviewed_by_human)
SELECT ('be070000-0000-4000-8000-00000000000' || fixture)::uuid, mv.id, tc.id,
       'be020000-0000-4000-8000-000000000001', 'Fixture', 'Fixture', 'Fixture', 'low', fixture <> 4
FROM generate_series(1, 4) fixture CROSS JOIN model_versions mv CROSS JOIN task_categories tc
WHERE mv.slug = 'gpt-5.4' AND tc.slug = 'general_chat_instruction';
INSERT INTO task_fit_evidence (summary_id, result_id, evidence_role)
VALUES
    ('be070000-0000-4000-8000-000000000001', 'be040000-0000-4000-8000-000000000001', 'strength'),
    ('be070000-0000-4000-8000-000000000002', 'be040000-0000-4000-8000-000000000001', 'strength'),
    ('be070000-0000-4000-8000-000000000002', 'be040000-0000-4000-8000-000000000002', 'limit'),
    ('be070000-0000-4000-8000-000000000004', 'be040000-0000-4000-8000-000000000001', 'strength');

-- EVD-01: Exercise all review × publication × redistribution combinations.
-- The all-true case (7) is the only public task-fit summary and citation.
INSERT INTO eval_runs (id, protocol_id, model_version_id, snapshot_id, batch_id, evaluated_at)
SELECT ('be110000-0000-4000-8000-00000000000' || mask)::uuid, ep.id, mv.id,
       CASE WHEN mask & 1 = 1 THEN 'be010000-0000-4000-8000-000000000001'
            ELSE 'be010000-0000-4000-8000-000000000002' END::uuid,
       CASE WHEN mask & 2 = 2 THEN 'be020000-0000-4000-8000-000000000001'
            ELSE 'be020000-0000-4000-8000-000000000002' END::uuid,
       current_date
FROM generate_series(0, 7) mask
CROSS JOIN model_versions mv CROSS JOIN evaluation_protocols ep
WHERE mv.slug = 'gpt-5.4' AND ep.slug = 'epoch-eci-beta-irt-2026-11';

INSERT INTO benchmark_results (id, eval_run_id, metric_id, metric_value)
SELECT ('be120000-0000-4000-8000-00000000000' || mask)::uuid,
       ('be110000-0000-4000-8000-00000000000' || mask)::uuid, m.id, 42 + mask
FROM generate_series(0, 7) mask CROSS JOIN metrics m
WHERE m.slug = 'epoch_eci_beta_irt_v2026_11';

INSERT INTO task_fit_summaries
    (id, model_version_id, task_category_id, batch_id, best_supported_summary, tradeoffs_summary, limits_summary, confidence_level, reviewed_by_human)
SELECT ('be130000-0000-4000-8000-00000000000' || mask)::uuid, mv.id, tc.id,
       CASE WHEN mask & 2 = 2 THEN 'be020000-0000-4000-8000-000000000001'
            ELSE 'be020000-0000-4000-8000-000000000002' END::uuid,
       'Decision table fixture', 'Fixture', 'Fixture', 'low', mask & 4 = 4
FROM generate_series(0, 7) mask CROSS JOIN model_versions mv CROSS JOIN task_categories tc
WHERE mv.slug = 'gpt-5.4' AND tc.slug = 'general_chat_instruction';

INSERT INTO task_fit_evidence (summary_id, result_id, evidence_role)
SELECT ('be130000-0000-4000-8000-00000000000' || mask)::uuid,
       ('be120000-0000-4000-8000-00000000000' || mask)::uuid, 'strength'
FROM generate_series(0, 7) mask;

DO $$
DECLARE
    reader text;
    fixture record;
    visible uuid[];
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles r
        WHERE r.rolname = 'bench_catalog_reader' AND r.rolcanlogin AND NOT r.rolbypassrls
          AND NOT r.rolsuper AND NOT r.rolinherit AND NOT r.rolcreaterole AND NOT r.rolcreatedb
          AND NOT r.rolreplication AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
    ) THEN
        RAISE EXCEPTION 'Invalid reader role attributes';
    END IF;

    FOREACH reader IN ARRAY ARRAY['anon', 'authenticated', 'bench_catalog_reader'] LOOP
        EXECUTE format('SET LOCAL ROLE %I', reader);
        FOR fixture IN
            SELECT * FROM (VALUES
                ('source_snapshots', 'id',         'be01'),
                ('eval_runs', 'id',                'be03'),
                ('benchmark_results', 'id',        'be04'),
                ('model_deployment_prices', 'id',  'be06'),
                ('task_fit_summaries', 'id',       'be07'),
                ('task_fit_evidence', 'summary_id','be07')
            ) AS gate(relation, id_column, prefix)
        LOOP
            EXECUTE format(
                'SELECT array_agg(%1$I) FROM public.%2$I WHERE %1$I BETWEEN %3$L AND %4$L',
                fixture.id_column, fixture.relation, fixture.prefix || '0000-0000-4000-8000-000000000001',
                fixture.prefix || '0000-0000-4000-8000-000000000004'
            ) INTO visible;
            IF visible IS DISTINCT FROM ARRAY[(fixture.prefix || '0000-0000-4000-8000-000000000001')::uuid] THEN
                RAISE EXCEPTION '% on % returned %', reader, fixture.relation, visible;
            END IF;
        END LOOP;
        -- Raw scores require a published model/batch and redistributable source.
        IF (SELECT array_agg(metric_value ORDER BY metric_value) FROM public_leaderboard_results
            WHERE source_slug LIKE 'bench-qa-%') IS DISTINCT FROM ARRAY[42, 45, 49]::numeric[]
            OR NOT EXISTS (SELECT 1 FROM public_models_catalog WHERE model_slug = 'gpt-5-4')
            OR EXISTS (SELECT 1 FROM public_models_catalog WHERE model_slug = 'claude-opus-4-5') THEN
            RAISE EXCEPTION 'Wrong view visibility for %', reader;
        END IF;

        IF (SELECT array_agg(id) FROM task_fit_summaries
            WHERE id BETWEEN 'be130000-0000-4000-8000-000000000000' AND 'be130000-0000-4000-8000-000000000007')
                IS DISTINCT FROM ARRAY['be130000-0000-4000-8000-000000000007'::uuid]
            OR (SELECT array_agg(summary_id) FROM task_fit_evidence
            WHERE summary_id BETWEEN 'be130000-0000-4000-8000-000000000000' AND 'be130000-0000-4000-8000-000000000007')
                IS DISTINCT FROM ARRAY['be130000-0000-4000-8000-000000000007'::uuid] THEN
            RAISE EXCEPTION 'EVD-01 eligibility matrix failed for %', reader;
        END IF;

        FOR fixture IN
            SELECT c.oid, c.relname FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relowner = (SELECT relowner FROM pg_class WHERE oid = 'public.models'::regclass)
              AND c.relkind IN ('r', 'v') AND c.relname IN (
                'schema_migrations', 'licenses', 'modalities', 'task_categories', 'source_snapshots', 'ingestion_batches',
                'ingestion_batch_snapshots', 'providers', 'models', 'model_versions', 'model_aliases', 'model_deployments',
                'model_deployment_prices', 'model_capabilities', 'model_version_capabilities', 'population_cohorts',
                'population_cohort_members', 'harnesses', 'skills', 'skill_versions', 'skill_version_capabilities',
                'mcp_integrations', 'benchmarks', 'benchmark_versions', 'metrics', 'benchmark_task_map',
                'benchmark_selections', 'evaluation_protocols', 'eval_runs', 'eval_run_skills', 'benchmark_results',
                'task_fit_summaries', 'task_fit_evidence', 'public_models_catalog', 'public_leaderboard_results'
              )
        LOOP
            IF has_table_privilege(fixture.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
               OR has_any_column_privilege(fixture.oid, 'INSERT, UPDATE, REFERENCES') THEN
                RAISE EXCEPTION 'Unexpected write grants on % for %', fixture.relname, reader;
            END IF;
        END LOOP;

        IF has_column_privilege('source_snapshots', 'raw_artifact_id', 'SELECT')
            OR has_column_privilege('eval_runs', 'raw_artifact_id', 'SELECT')
            OR has_schema_privilege('bench_private', 'USAGE')
            OR has_schema_privilege('public', 'CREATE') THEN
            RAISE EXCEPTION 'Internal access for %', reader;
        END IF;
        BEGIN
            UPDATE public.models SET name = 'unauthorized edit' WHERE slug = 'gpt-5-4';
            RAISE EXCEPTION 'Unexpected successful UPDATE for %', reader;
        EXCEPTION WHEN insufficient_privilege THEN
            NULL;
        END;
        RESET ROLE;
    END LOOP;
END
$$;

ROLLBACK;
