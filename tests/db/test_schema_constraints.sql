-- Run as the migration owner after seeds 01-03. All fixtures roll back on completion.
BEGIN;

DO $$
DECLARE
    v_provider_id uuid;
    v_modality_id uuid;
    v_protocol_id uuid;
    v_metric_a uuid;
    v_metric_b uuid;
    v_metric_c uuid;
    v_test_model_id uuid;
    v_test_mv_1_id uuid;
    v_test_mv_2_id uuid;
    v_deployment_id uuid;
    v_skill_id uuid;
    v_snapshot_id uuid;
    v_eval_run_id uuid;
    v_constraint text;
BEGIN
    -- Resolve seeded parent identifiers
    SELECT id INTO v_provider_id FROM providers WHERE slug = 'openai';
    SELECT id INTO v_modality_id FROM modalities WHERE slug = 'llms';
    SELECT id INTO v_protocol_id FROM evaluation_protocols WHERE slug = 'epoch-eci-beta-irt-2026-11';
    SELECT id INTO v_metric_a FROM metrics WHERE slug = 'accuracy_pct';
    SELECT id INTO v_metric_b FROM metrics WHERE slug = 'pass_at_1';
    SELECT id INTO v_metric_c FROM metrics WHERE slug = 'pass_at_2';

    IF v_provider_id IS NULL OR v_modality_id IS NULL OR v_protocol_id IS NULL
       OR v_metric_a IS NULL OR v_metric_b IS NULL OR v_metric_c IS NULL THEN
        RAISE EXCEPTION 'Required seeded rows are missing; ensure seeds/01..03 are loaded';
    END IF;

    -- ------------------------------------------------------------------------
    -- 1. Valid baseline inserts (positive controls)
    -- ------------------------------------------------------------------------
    INSERT INTO models (provider_id, primary_modality_id, slug, name, access_type)
    VALUES (v_provider_id, v_modality_id, 'constraint-test-model', 'Constraint Test Model', 'api_closed')
    RETURNING id INTO v_test_model_id;

    INSERT INTO model_versions (model_id, slug, version_label, context_window, total_params_b, active_params_b, is_current)
    VALUES (v_test_model_id, 'constraint-test-mv-1', '1.0', 32768, 14.00, 7.00, TRUE)
    RETURNING id INTO v_test_mv_1_id;

    INSERT INTO model_versions (model_id, slug, version_label, context_window, total_params_b, active_params_b, is_current)
    VALUES (v_test_model_id, 'constraint-test-mv-2', '0.9', 32768, 14.00, 14.00, FALSE)
    RETURNING id INTO v_test_mv_2_id;

    INSERT INTO model_deployments (model_version_id, host_provider_id, endpoint_slug, deployment_type)
    VALUES (v_test_mv_1_id, v_provider_id, 'constraint-test-ep', 'serverless_api')
    RETURNING id INTO v_deployment_id;

    INSERT INTO model_deployment_prices (
        deployment_id, input_price_per_1m_usd, output_price_per_1m_usd, unit_price_usd,
        effective_from, effective_to, is_current
    )
    VALUES
        (v_deployment_id, 1.0000, 2.0000, 0.010000, '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z', TRUE),
        (v_deployment_id, 2.0000, 4.0000, 0.020000, '2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z', FALSE);

    INSERT INTO skills (slug, name, skill_type, summary)
    VALUES ('constraint-test-skill', 'Constraint Test Skill', 'procedural_markdown', 'Temporary test skill')
    RETURNING id INTO v_skill_id;

    INSERT INTO skill_versions (skill_id, version_label, is_current)
    VALUES
        (v_skill_id, '1.0.0', TRUE),
        (v_skill_id, '1.0.1', FALSE);

    INSERT INTO source_snapshots (
        source_slug, source_url, license_slug, redistribution_allowed, attribution_text, sha256_checksum
    )
    VALUES (
        'constraint-test-src', 'https://example.invalid', 'CC0-1.0', TRUE, 'Constraint test snapshot', 'constraint-test-sha'
    )
    RETURNING id INTO v_snapshot_id;

    INSERT INTO eval_runs (protocol_id, model_version_id, snapshot_id, evaluated_at)
    VALUES (v_protocol_id, v_test_mv_1_id, v_snapshot_id, current_date)
    RETURNING id INTO v_eval_run_id;

    INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, ci_lower, ci_upper, std_error, sample_size, is_primary)
    VALUES
        (v_eval_run_id, v_metric_a, 50.0, 45.0, 55.0, 0.0, 100, TRUE),
        (v_eval_run_id, v_metric_b, 60.0, 55.0, 65.0, 1.2, 50, FALSE);

    -- ------------------------------------------------------------------------
    -- 2. models.slug format CHECK constraints
    -- ------------------------------------------------------------------------
    BEGIN
        INSERT INTO models (provider_id, primary_modality_id, slug, name, access_type)
        VALUES (v_provider_id, v_modality_id, 'Bad-Slug', 'Bad Uppercase', 'api_closed');
        RAISE EXCEPTION 'Expected check_violation for uppercase models.slug';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO models (provider_id, primary_modality_id, slug, name, access_type)
        VALUES (v_provider_id, v_modality_id, 'bad slug', 'Bad Spaces', 'api_closed');
        RAISE EXCEPTION 'Expected check_violation for spaces in models.slug';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO models (provider_id, primary_modality_id, slug, name, access_type)
        VALUES (v_provider_id, v_modality_id, repeat('a', 101), 'Bad Length', 'api_closed');
        RAISE EXCEPTION 'Expected check_violation for >100 char models.slug';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- ------------------------------------------------------------------------
    -- 3. model_versions CHECK constraints
    -- ------------------------------------------------------------------------
    BEGIN
        INSERT INTO model_versions (model_id, slug, version_label, total_params_b, active_params_b, is_current)
        VALUES (v_test_model_id, 'constraint-test-mv-active-gt', '1.1', 10.00, 12.00, FALSE);
        RAISE EXCEPTION 'Expected check_violation for active_params_b > total_params_b';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_versions (model_id, slug, version_label, total_params_b, is_current)
        VALUES (v_test_model_id, 'constraint-test-mv-params-zero', '1.2', 0, FALSE);
        RAISE EXCEPTION 'Expected check_violation for total_params_b = 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_versions (model_id, slug, version_label, total_params_b, is_current)
        VALUES (v_test_model_id, 'constraint-test-mv-params-neg', '1.3', -1.00, FALSE);
        RAISE EXCEPTION 'Expected check_violation for total_params_b < 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_versions (model_id, slug, version_label, context_window, is_current)
        VALUES (v_test_model_id, 'constraint-test-mv-ctx-zero', '1.4', 0, FALSE);
        RAISE EXCEPTION 'Expected check_violation for context_window = 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_versions (model_id, slug, version_label, context_window, is_current)
        VALUES (v_test_model_id, 'constraint-test-mv-ctx-neg', '1.5', -100, FALSE);
        RAISE EXCEPTION 'Expected check_violation for context_window < 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- ------------------------------------------------------------------------
    -- 4. model_deployment_prices CHECK constraints
    -- ------------------------------------------------------------------------
    BEGIN
        INSERT INTO model_deployment_prices (deployment_id, input_price_per_1m_usd, is_current)
        VALUES (v_deployment_id, -0.01, FALSE);
        RAISE EXCEPTION 'Expected check_violation for negative input_price_per_1m_usd';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_deployment_prices (deployment_id, output_price_per_1m_usd, is_current)
        VALUES (v_deployment_id, -0.01, FALSE);
        RAISE EXCEPTION 'Expected check_violation for negative output_price_per_1m_usd';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_deployment_prices (deployment_id, unit_price_usd, is_current)
        VALUES (v_deployment_id, -0.000001, FALSE);
        RAISE EXCEPTION 'Expected check_violation for negative unit_price_usd';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_deployment_prices (deployment_id, effective_from, effective_to, is_current)
        VALUES (v_deployment_id, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', FALSE);
        RAISE EXCEPTION 'Expected check_violation for effective_to = effective_from';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO model_deployment_prices (deployment_id, effective_from, effective_to, is_current)
        VALUES (v_deployment_id, '2026-11-02T00:00:00Z', '2026-11-01T00:00:00Z', FALSE);
        RAISE EXCEPTION 'Expected check_violation for effective_to < effective_from';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- ------------------------------------------------------------------------
    -- 5. benchmark_results CHECK constraints
    -- ------------------------------------------------------------------------
    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, ci_lower, ci_upper, is_primary)
        VALUES (v_eval_run_id, v_metric_c, NULL, 55.0, 50.0, FALSE);
        RAISE EXCEPTION 'Expected check_violation for ci_lower > ci_upper';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, ci_lower, ci_upper, is_primary)
        VALUES (v_eval_run_id, v_metric_c, 40.0, 45.0, 55.0, FALSE);
        RAISE EXCEPTION 'Expected check_violation for metric_value < ci_lower';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, ci_lower, ci_upper, is_primary)
        VALUES (v_eval_run_id, v_metric_c, 60.0, 45.0, 55.0, FALSE);
        RAISE EXCEPTION 'Expected check_violation for metric_value > ci_upper';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, sample_size, is_primary)
        VALUES (v_eval_run_id, v_metric_c, 50.0, 0, FALSE);
        RAISE EXCEPTION 'Expected check_violation for sample_size = 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, sample_size, is_primary)
        VALUES (v_eval_run_id, v_metric_c, 50.0, -5, FALSE);
        RAISE EXCEPTION 'Expected check_violation for sample_size < 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, std_error, is_primary)
        VALUES (v_eval_run_id, v_metric_c, 50.0, -0.0001, FALSE);
        RAISE EXCEPTION 'Expected check_violation for std_error < 0';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- ------------------------------------------------------------------------
    -- 6. Partial unique index invariants (is_current = TRUE / is_primary = TRUE)
    -- ------------------------------------------------------------------------
    BEGIN
        INSERT INTO model_versions (model_id, slug, version_label, is_current)
        VALUES (v_test_model_id, 'constraint-test-mv-dup', '2.0', TRUE);
        RAISE EXCEPTION 'Expected unique_violation for duplicate current model_version';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IS DISTINCT FROM 'idx_one_current_version_per_model' THEN
            RAISE EXCEPTION 'Unexpected constraint % for duplicate current model_version', v_constraint;
        END IF;
    END;

    BEGIN
        INSERT INTO model_deployment_prices (deployment_id, input_price_per_1m_usd, is_current)
        VALUES (v_deployment_id, 3.0000, TRUE);
        RAISE EXCEPTION 'Expected unique_violation for duplicate current model_deployment_price';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IS DISTINCT FROM 'idx_one_current_price_per_deployment' THEN
            RAISE EXCEPTION 'Unexpected constraint % for duplicate current price', v_constraint;
        END IF;
    END;

    BEGIN
        INSERT INTO skill_versions (skill_id, version_label, is_current)
        VALUES (v_skill_id, '2.0.0', TRUE);
        RAISE EXCEPTION 'Expected unique_violation for duplicate current skill_version';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IS DISTINCT FROM 'idx_one_current_version_per_skill' THEN
            RAISE EXCEPTION 'Unexpected constraint % for duplicate current skill_version', v_constraint;
        END IF;
    END;

    BEGIN
        INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, is_primary)
        VALUES (v_eval_run_id, v_metric_c, 70.0, TRUE);
        RAISE EXCEPTION 'Expected unique_violation for duplicate primary benchmark_result';
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IS DISTINCT FROM 'idx_one_primary_metric_per_run' THEN
            RAISE EXCEPTION 'Unexpected constraint % for duplicate primary metric', v_constraint;
        END IF;
    END;
END
$$;

ROLLBACK;
