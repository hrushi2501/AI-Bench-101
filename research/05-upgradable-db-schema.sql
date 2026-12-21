-- ============================================================================
-- Bench 101: Production-Ready Upgradable Supabase Postgres Schema (V4)
-- Normalized, Indexed & Upgrade-Safe:
--   1. Schema migration tracking (`schema_migrations`) + reusable `set_updated_at()` trigger
--   2. Normalized `licenses` lookup table (prevents free-text license drift)
--   3. Normalized `skill_version_capabilities` join table (mirrors `model_version_capabilities`)
--   4. Strict CHECK constraints (params, prices, dates, CIs, sample sizes)
--   5. Partial unique indexes enforcing single `is_current` / `is_primary` invariants
--   6. GIN & composite indexes for JSONB extensibility and hot 16 GB / leaderboard queries
--   7. Supabase RLS + `security_invoker = true` public views (`public_models_catalog`, `public_leaderboard_results`)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 0. SCHEMA MIGRATION TRACKING & SHARED TRIGGERS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS schema_migrations (
    version         TEXT PRIMARY KEY,
    description     TEXT NOT NULL,
    applied_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schema_migrations (version, description)
VALUES ('v4.0.0', 'Normalized licenses, skill capabilities, catalog publication, least-privilege RLS and security-invoker views')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1. EXTENSIBLE TAXONOMIES & CANONICAL LICENSES
-- ----------------------------------------------------------------------------

CREATE TABLE licenses (
    slug                TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    spdx_id             TEXT,
    is_osi_approved     BOOLEAN NOT NULL DEFAULT FALSE,
    commercial_allowed  BOOLEAN NOT NULL DEFAULT FALSE,
    attribution_required BOOLEAN NOT NULL DEFAULT TRUE,
    license_url         TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE modalities (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    description     TEXT,
    display_order   INT NOT NULL DEFAULT 100,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE task_categories (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    modality_id     UUID NOT NULL REFERENCES modalities(id) ON DELETE RESTRICT,
    parent_id       UUID REFERENCES task_categories(id) ON DELETE SET NULL,
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    description     TEXT,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. SOURCE SNAPSHOTS & IDEMPOTENT INGESTION BATCHES
-- ----------------------------------------------------------------------------

CREATE TABLE source_snapshots (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_slug     TEXT NOT NULL,
    source_url      TEXT NOT NULL,
    source_version  TEXT,
    license_slug    TEXT NOT NULL,
    redistribution_allowed BOOLEAN NOT NULL DEFAULT FALSE,
    attribution_text TEXT NOT NULL,
    sha256_checksum TEXT NOT NULL,
    raw_artifact_id TEXT,
    fetched_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_slug, sha256_checksum)
);

CREATE TABLE ingestion_batches (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT NOT NULL UNIQUE,
    pipeline_name   TEXT NOT NULL,
    pipeline_version TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('running', 'staged', 'published', 'failed', 'rolled_back')),
    records_upserted INT NOT NULL DEFAULT 0 CHECK (records_upserted >= 0),
    records_quarantined INT NOT NULL DEFAULT 0 CHECK (records_quarantined >= 0),
    started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at    TIMESTAMPTZ,
    notes           TEXT
);

CREATE TABLE ingestion_batch_snapshots (
    batch_id        UUID NOT NULL REFERENCES ingestion_batches(id) ON DELETE CASCADE,
    snapshot_id     UUID NOT NULL REFERENCES source_snapshots(id) ON DELETE RESTRICT,
    PRIMARY KEY (batch_id, snapshot_id)
);

-- ----------------------------------------------------------------------------
-- 3. PROVIDERS, MODELS, VERSIONS, LIFECYCLE, ALIASES & DEPLOYMENT PRICING
-- ----------------------------------------------------------------------------

CREATE TABLE providers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    provider_type   TEXT NOT NULL CHECK (provider_type IN ('lab', 'api_host', 'open_community', 'hybrid')),
    website_url     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE models (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id     UUID NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
    primary_modality_id UUID NOT NULL REFERENCES modalities(id) ON DELETE RESTRICT,
    slug            TEXT NOT NULL UNIQUE CHECK (
        length(slug) <= 100 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ),
    name            TEXT NOT NULL,
    access_type     TEXT NOT NULL CHECK (access_type IN ('api_closed', 'open_weights', 'hybrid')),
    is_published    BOOLEAN NOT NULL DEFAULT FALSE,
    weights_license TEXT REFERENCES licenses(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
    api_commercial_allowed BOOLEAN,
    lifecycle_status TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle_status IN ('active', 'deprecated', 'shut_down')),
    replaced_by_model_id UUID REFERENCES models(id) ON DELETE SET NULL,
    release_date    DATE,
    metadata_schema_version INT NOT NULL DEFAULT 1,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_models_updated_at
    BEFORE UPDATE ON models
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE model_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_id        UUID NOT NULL REFERENCES models(id) ON DELETE CASCADE,
    slug            TEXT NOT NULL UNIQUE,
    version_label   TEXT NOT NULL,
    context_window  INT CHECK (context_window IS NULL OR context_window > 0),
    max_output_tokens INT CHECK (max_output_tokens IS NULL OR max_output_tokens > 0),
    total_params_b  NUMERIC(10, 2) CHECK (total_params_b IS NULL OR total_params_b > 0),
    active_params_b NUMERIC(10, 2) CHECK (active_params_b IS NULL OR active_params_b > 0),
    is_current      BOOLEAN NOT NULL DEFAULT TRUE,
    released_at     DATE,
    metadata_schema_version INT NOT NULL DEFAULT 1,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (active_params_b IS NULL OR total_params_b IS NULL OR active_params_b <= total_params_b)
);

CREATE TABLE model_aliases (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
    source_name     TEXT NOT NULL,
    raw_identifier  TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_name, raw_identifier)
);

CREATE TABLE model_deployments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
    host_provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
    endpoint_slug   TEXT NOT NULL,
    deployment_type TEXT NOT NULL CHECK (deployment_type IN ('serverless_api', 'dedicated', 'local_quantized', 'batch_api')),
    quantization    TEXT,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (model_version_id, host_provider_id, endpoint_slug)
);

CREATE TABLE model_deployment_prices (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    deployment_id   UUID NOT NULL REFERENCES model_deployments(id) ON DELETE CASCADE,
    snapshot_id     UUID REFERENCES source_snapshots(id) ON DELETE SET NULL,
    input_price_per_1m_usd        NUMERIC(10, 4) CHECK (input_price_per_1m_usd IS NULL OR input_price_per_1m_usd >= 0),
    output_price_per_1m_usd       NUMERIC(10, 4) CHECK (output_price_per_1m_usd IS NULL OR output_price_per_1m_usd >= 0),
    cached_input_price_per_1m_usd NUMERIC(10, 4) CHECK (cached_input_price_per_1m_usd IS NULL OR cached_input_price_per_1m_usd >= 0),
    unit_price_usd                NUMERIC(10, 6) CHECK (unit_price_usd IS NULL OR unit_price_usd >= 0),
    unit_price_basis              TEXT,
    median_ttft_ms                INT CHECK (median_ttft_ms IS NULL OR median_ttft_ms >= 0),
    median_ttfat_ms               INT CHECK (median_ttfat_ms IS NULL OR median_ttfat_ms >= 0),
    median_tps                    NUMERIC(10, 2) CHECK (median_tps IS NULL OR median_tps >= 0),
    effective_from                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    effective_to                  TIMESTAMPTZ,
    is_current                    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE TABLE model_capabilities (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    description     TEXT
);

CREATE TABLE model_version_capabilities (
    model_version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
    capability_id   UUID NOT NULL REFERENCES model_capabilities(id) ON DELETE CASCADE,
    support_level   TEXT NOT NULL DEFAULT 'supported' CHECK (support_level IN ('supported', 'partial', 'experimental')),
    PRIMARY KEY (model_version_id, capability_id)
);

CREATE TABLE population_cohorts (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    modality_id     UUID NOT NULL REFERENCES modalities(id) ON DELETE RESTRICT,
    name            TEXT NOT NULL,
    inclusion_rule  TEXT NOT NULL,
    cohort_version  TEXT NOT NULL DEFAULT '2026-11',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE population_cohort_members (
    cohort_id       UUID NOT NULL REFERENCES population_cohorts(id) ON DELETE CASCADE,
    model_version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
    PRIMARY KEY (cohort_id, model_version_id)
);

-- ----------------------------------------------------------------------------
-- 4. HARNESSES, SKILLS & MCP INTEGRATIONS
-- ----------------------------------------------------------------------------

CREATE TABLE harnesses (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    harness_type    TEXT NOT NULL CHECK (harness_type IN ('open_source', 'proprietary_cli', 'api_framework', 'custom')),
    language_runtime TEXT,
    resource_tier   TEXT CHECK (resource_tier IN ('ultra_light', 'standard', 'container_heavy')),
    peak_ram_mb     INT CHECK (peak_ram_mb IS NULL OR peak_ram_mb > 0),
    startup_time_ms INT CHECK (startup_time_ms IS NULL OR startup_time_ms >= 0),
    supports_skills_spec BOOLEAN NOT NULL DEFAULT FALSE,
    supports_mcp    BOOLEAN NOT NULL DEFAULT FALSE,
    sandbox_model   TEXT,
    source_url      TEXT,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE skills (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    skill_type      TEXT NOT NULL CHECK (skill_type IN ('procedural_markdown', 'workflow_template', 'code_module')),
    summary         TEXT NOT NULL,
    maintainer_status TEXT DEFAULT 'active' CHECK (maintainer_status IN ('active', 'community', 'unmaintained')),
    required_permissions TEXT[] NOT NULL DEFAULT '{}',
    source_url      TEXT,
    license         TEXT REFERENCES licenses(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_skills_updated_at
    BEFORE UPDATE ON skills
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE skill_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    skill_id        UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    version_label   TEXT NOT NULL,
    token_overhead  INT CHECK (token_overhead IS NULL OR token_overhead >= 0),
    module_count    INT CHECK (module_count IS NULL OR module_count >= 0),
    required_capability_slugs TEXT[] NOT NULL DEFAULT '{}',
    is_current      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (skill_id, version_label)
);

CREATE TABLE skill_version_capabilities (
    skill_version_id UUID NOT NULL REFERENCES skill_versions(id) ON DELETE CASCADE,
    capability_id   UUID NOT NULL REFERENCES model_capabilities(id) ON DELETE CASCADE,
    PRIMARY KEY (skill_version_id, capability_id)
);

CREATE TABLE mcp_integrations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    transport       TEXT NOT NULL CHECK (transport IN ('stdio', 'sse', 'streamable_http')),
    tool_count      INT CHECK (tool_count IS NULL OR tool_count >= 0),
    token_schema_overhead INT CHECK (token_schema_overhead IS NULL OR token_schema_overhead >= 0),
    auth_required   BOOLEAN NOT NULL DEFAULT TRUE,
    source_url      TEXT,
    license         TEXT REFERENCES licenses(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. BENCHMARKS, BENCHMARK VERSIONS & VERSIONED METRICS
-- ----------------------------------------------------------------------------

CREATE TABLE benchmarks (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    modality_id     UUID NOT NULL REFERENCES modalities(id) ON DELETE RESTRICT,
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    methodology_summary TEXT NOT NULL,
    what_it_measures TEXT NOT NULL,
    what_it_misses  TEXT NOT NULL,
    source_url      TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE benchmark_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    benchmark_id    UUID NOT NULL REFERENCES benchmarks(id) ON DELETE CASCADE,
    slug            TEXT NOT NULL UNIQUE,
    version_label   TEXT NOT NULL,
    task_count      INT CHECK (task_count IS NULL OR task_count > 0),
    saturation_status TEXT NOT NULL DEFAULT 'active' CHECK (saturation_status IN ('active', 'near_saturated', 'saturated', 'deprecated')),
    released_at     DATE,
    source_url      TEXT NOT NULL,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE metrics (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    version_label   TEXT NOT NULL DEFAULT '1.0',
    is_composite    BOOLEAN NOT NULL DEFAULT FALSE,
    benchmark_version_id UUID REFERENCES benchmark_versions(id) ON DELETE SET NULL,
    unit            TEXT NOT NULL,
    higher_is_better BOOLEAN NOT NULL DEFAULT TRUE,
    scale_min       NUMERIC(14, 4),
    scale_max       NUMERIC(14, 4),
    definition      TEXT NOT NULL,
    caveats         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (NOT is_composite OR benchmark_version_id IS NOT NULL),
    CHECK (scale_min IS NULL OR scale_max IS NULL OR scale_min <= scale_max)
);

CREATE TABLE benchmark_task_map (
    benchmark_version_id UUID NOT NULL REFERENCES benchmark_versions(id) ON DELETE CASCADE,
    task_category_id UUID NOT NULL REFERENCES task_categories(id) ON DELETE CASCADE,
    relevance_weight NUMERIC(3, 2) NOT NULL DEFAULT 1.00 CHECK (relevance_weight > 0 AND relevance_weight <= 1.00),
    PRIMARY KEY (benchmark_version_id, task_category_id)
);

CREATE TABLE benchmark_selections (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    selection_version TEXT NOT NULL,
    task_category_id UUID NOT NULL REFERENCES task_categories(id) ON DELETE CASCADE,
    cohort_id       UUID NOT NULL REFERENCES population_cohorts(id) ON DELETE CASCADE,
    benchmark_version_id UUID NOT NULL REFERENCES benchmark_versions(id) ON DELETE CASCADE,
    selection_tier  TEXT NOT NULL CHECK (selection_tier IN ('default_comparison', 'specialist', 'historical')),
    display_order   INT NOT NULL DEFAULT 10,
    composite_score NUMERIC(5, 2),
    eligible_models_count   INT,
    evaluated_models_count  INT,
    comparable_models_count INT,
    coverage_pct            NUMERIC(5, 2),
    redundancy_penalty      NUMERIC(5, 2) DEFAULT 0.00,
    selection_rationale     TEXT,
    is_current      BOOLEAN NOT NULL DEFAULT TRUE,
    effective_from  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (selection_version, task_category_id, cohort_id, benchmark_version_id)
);

-- ----------------------------------------------------------------------------
-- 6. EVALUATION PROTOCOLS, RUNS, MULTI-SKILL & UNCERTAINTY RESULTS
-- ----------------------------------------------------------------------------

CREATE TABLE evaluation_protocols (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT NOT NULL UNIQUE,
    benchmark_version_id UUID NOT NULL REFERENCES benchmark_versions(id) ON DELETE CASCADE,
    harness_id      UUID REFERENCES harnesses(id) ON DELETE SET NULL,
    harness_version TEXT,
    reasoning_effort TEXT,
    execution_budget_usd NUMERIC(10, 4),
    style_control   BOOLEAN,
    subtitle_mode   TEXT,
    duration_bucket TEXT,
    provenance_tier TEXT NOT NULL CHECK (
        provenance_tier IN ('standardized_harness', 'third_party_leaderboard', 'self_reported')
    ),
    protocol_notes  TEXT,
    conditions      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE eval_runs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    protocol_id     UUID NOT NULL REFERENCES evaluation_protocols(id) ON DELETE RESTRICT,
    model_version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
    snapshot_id     UUID NOT NULL REFERENCES source_snapshots(id) ON DELETE RESTRICT,
    batch_id        UUID REFERENCES ingestion_batches(id) ON DELETE SET NULL,
    paired_eval_group_id UUID,
    eval_condition  TEXT NOT NULL DEFAULT 'standard' CHECK (
        eval_condition IN ('standard', 'baseline_no_skill', 'with_curated_skill', 'with_self_skill')
    ),
    evaluated_at    DATE NOT NULL,
    raw_artifact_id TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE eval_run_skills (
    eval_run_id     UUID NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
    skill_version_id UUID NOT NULL REFERENCES skill_versions(id) ON DELETE RESTRICT,
    was_invoked     BOOLEAN,
    PRIMARY KEY (eval_run_id, skill_version_id)
);

CREATE TABLE benchmark_results (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    eval_run_id     UUID NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
    metric_id       UUID NOT NULL REFERENCES metrics(id) ON DELETE RESTRICT,
    metric_value    NUMERIC(14, 4),
    ci_lower        NUMERIC(14, 4),
    ci_upper        NUMERIC(14, 4),
    std_error       NUMERIC(14, 4) CHECK (std_error IS NULL OR std_error >= 0),
    sample_size     INT CHECK (sample_size IS NULL OR sample_size > 0),
    is_primary      BOOLEAN NOT NULL DEFAULT FALSE,
    is_missing      BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (eval_run_id, metric_id),
    CHECK (ci_lower IS NULL OR ci_upper IS NULL OR ci_lower <= ci_upper),
    CHECK (metric_value IS NULL OR ci_lower IS NULL OR ci_lower <= metric_value),
    CHECK (metric_value IS NULL OR ci_upper IS NULL OR metric_value <= ci_upper)
);

-- ----------------------------------------------------------------------------
-- 7. EVIDENCE-BACKED TASK-FIT SUMMARIES
-- ----------------------------------------------------------------------------

CREATE TABLE task_fit_summaries (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
    task_category_id UUID NOT NULL REFERENCES task_categories(id) ON DELETE CASCADE,
    harness_id      UUID REFERENCES harnesses(id) ON DELETE SET NULL,
    batch_id        UUID REFERENCES ingestion_batches(id) ON DELETE SET NULL,
    best_supported_summary TEXT NOT NULL,
    tradeoffs_summary TEXT NOT NULL,
    limits_summary  TEXT NOT NULL,
    confidence_level TEXT NOT NULL CHECK (confidence_level IN ('high', 'medium', 'low', 'insufficient')),
    generated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_by_human BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (model_version_id, task_category_id, harness_id)
);

CREATE TABLE task_fit_evidence (
    summary_id      UUID NOT NULL REFERENCES task_fit_summaries(id) ON DELETE CASCADE,
    result_id       UUID NOT NULL REFERENCES benchmark_results(id) ON DELETE CASCADE,
    evidence_role   TEXT NOT NULL CHECK (evidence_role IN ('strength', 'tradeoff', 'limit')),
    PRIMARY KEY (summary_id, result_id, evidence_role)
);

-- ----------------------------------------------------------------------------
-- 8. OPTIMIZED INDEXES, UNIQUE INVARIANTS & SUPABASE ROW-LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------

-- Enforce single active/primary invariants
CREATE UNIQUE INDEX idx_one_current_version_per_model ON model_versions(model_id) WHERE is_current = TRUE;
CREATE UNIQUE INDEX idx_one_current_price_per_deployment ON model_deployment_prices(deployment_id) WHERE is_current = TRUE;
CREATE UNIQUE INDEX idx_one_current_version_per_skill ON skill_versions(skill_id) WHERE is_current = TRUE;
CREATE UNIQUE INDEX idx_one_primary_metric_per_run ON benchmark_results(eval_run_id) WHERE is_primary = TRUE;

-- Hot query & filtering indexes
CREATE INDEX idx_snapshots_public ON source_snapshots(source_slug) WHERE redistribution_allowed = TRUE;
CREATE INDEX idx_models_active ON models(primary_modality_id) WHERE lifecycle_status = 'active';
CREATE INDEX idx_model_versions_params ON model_versions(total_params_b, active_params_b) WHERE is_current = TRUE;
CREATE INDEX idx_protocols_bench ON evaluation_protocols(benchmark_version_id);
CREATE INDEX idx_protocols_conditions ON evaluation_protocols USING GIN (conditions);
CREATE INDEX idx_models_metadata ON models USING GIN (metadata);
CREATE INDEX idx_eval_runs_protocol_model ON eval_runs(protocol_id, model_version_id);
CREATE INDEX idx_eval_runs_paired ON eval_runs(paired_eval_group_id) WHERE paired_eval_group_id IS NOT NULL;
CREATE INDEX idx_results_metric_val ON benchmark_results(metric_id, metric_value DESC) WHERE is_missing = FALSE;
CREATE INDEX idx_prices_snapshot ON model_deployment_prices(snapshot_id);
CREATE INDEX idx_selections_current ON benchmark_selections(task_category_id, cohort_id) WHERE is_current = TRUE;

-- Supabase already supplies anon/authenticated. Create a dedicated login with
-- no credential here; set its password separately through psql's \password.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bench_catalog_reader') THEN
        CREATE ROLE bench_catalog_reader LOGIN NOINHERIT;
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_roles r WHERE r.rolname = 'bench_catalog_reader'
        AND (NOT r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR
             r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR
             EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid))
    ) THEN
        RAISE EXCEPTION 'bench_catalog_reader must be an unprivileged login with no role memberships';
    END IF;
END
$$;

ALTER ROLE bench_catalog_reader SET statement_timeout = '5s';
ALTER ROLE bench_catalog_reader SET search_path = public;
GRANT USAGE ON SCHEMA public TO bench_catalog_reader;

-- Supabase default ACLs can grant API roles access on creation. Set this
-- catalog's grants explicitly without changing defaults for unrelated tables.
DO $$
DECLARE
    catalog_table text;
BEGIN
    FOREACH catalog_table IN ARRAY ARRAY[
        'schema_migrations', 'licenses', 'modalities', 'task_categories', 'source_snapshots',
        'ingestion_batches', 'ingestion_batch_snapshots', 'providers', 'models', 'model_versions',
        'model_aliases', 'model_deployments', 'model_deployment_prices', 'model_capabilities',
        'model_version_capabilities', 'population_cohorts', 'population_cohort_members',
        'harnesses', 'skills', 'skill_versions', 'skill_version_capabilities', 'mcp_integrations',
        'benchmarks', 'benchmark_versions', 'metrics', 'benchmark_task_map', 'benchmark_selections',
        'evaluation_protocols', 'eval_runs', 'eval_run_skills', 'benchmark_results',
        'task_fit_summaries', 'task_fit_evidence'
    ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, bench_catalog_reader', catalog_table);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', catalog_table);
    END LOOP;
END
$$;

CREATE POLICY catalog_modalities ON modalities FOR SELECT USING (true);
CREATE POLICY catalog_providers ON providers FOR SELECT USING (true);
CREATE POLICY catalog_licenses ON licenses FOR SELECT USING (true);
CREATE POLICY catalog_benchmarks ON benchmarks FOR SELECT USING (true);
CREATE POLICY catalog_benchmark_versions ON benchmark_versions FOR SELECT USING (true);
CREATE POLICY catalog_metrics ON metrics FOR SELECT USING (true);
CREATE POLICY catalog_protocols ON evaluation_protocols FOR SELECT USING (true);
CREATE POLICY catalog_models ON models FOR SELECT USING (is_published);
CREATE POLICY catalog_model_versions ON model_versions FOR SELECT USING (
    EXISTS (SELECT 1 FROM models m WHERE m.id = model_versions.model_id)
);
CREATE POLICY catalog_model_deployments ON model_deployments FOR SELECT USING (
    EXISTS (SELECT 1 FROM model_versions mv WHERE mv.id = model_deployments.model_version_id)
);
CREATE POLICY catalog_published_batches ON ingestion_batches FOR SELECT USING (status = 'published');

GRANT SELECT (id, status) ON ingestion_batches TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, provider_id, primary_modality_id, slug, name, access_type, weights_license, lifecycle_status)
    ON models TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, model_id, slug, context_window, max_output_tokens, total_params_b, active_params_b, is_current)
    ON model_versions TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, slug, name) ON providers TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, slug) ON modalities TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (slug, commercial_allowed) ON licenses TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, slug) ON benchmarks TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, benchmark_id, slug) ON benchmark_versions TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, benchmark_version_id, slug, provenance_tier)
    ON evaluation_protocols TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, slug, unit, higher_is_better) ON metrics TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id) ON model_deployments TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, source_slug, source_url, source_version, license_slug, redistribution_allowed, attribution_text)
    ON source_snapshots TO anon, authenticated, bench_catalog_reader;
GRANT SELECT (id, protocol_id, model_version_id, snapshot_id, evaluated_at)
    ON eval_runs TO anon, authenticated, bench_catalog_reader;
GRANT SELECT ON benchmark_results, model_deployment_prices, task_fit_summaries, task_fit_evidence
    TO anon, authenticated, bench_catalog_reader;
REVOKE EXECUTE ON FUNCTION set_updated_at() FROM PUBLIC, anon, authenticated, bench_catalog_reader;

-- Restricted evidence is invisible to callers. This predicate must inspect
-- every linked result as the table owner, including links hidden by RLS.
CREATE SCHEMA bench_private;
REVOKE ALL ON SCHEMA bench_private FROM PUBLIC, anon, authenticated, bench_catalog_reader;

CREATE FUNCTION bench_private.summary_has_public_evidence(candidate_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT COALESCE(bool_and(ss.redistribution_allowed AND NOT br.is_missing
        AND br.metric_value IS NOT NULL AND COALESCE(ib.status = 'published', false)
        AND m.is_published AND er.model_version_id = summary.model_version_id), false)
    FROM public.task_fit_evidence tfe
    JOIN public.task_fit_summaries summary ON summary.id = tfe.summary_id
    JOIN public.benchmark_results br ON br.id = tfe.result_id
    JOIN public.eval_runs er ON er.id = br.eval_run_id
    JOIN public.source_snapshots ss ON ss.id = er.snapshot_id
    JOIN public.model_versions mv ON mv.id = er.model_version_id
    JOIN public.models m ON m.id = mv.model_id
    LEFT JOIN public.ingestion_batches ib ON ib.id = er.batch_id
    WHERE tfe.summary_id = candidate_id;
$$;

REVOKE ALL ON FUNCTION bench_private.summary_has_public_evidence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bench_private.summary_has_public_evidence(uuid)
    TO anon, authenticated, bench_catalog_reader;

CREATE POLICY "public_read_redistributable_snapshots" ON source_snapshots
    FOR SELECT USING (redistribution_allowed = TRUE);

CREATE POLICY "public_read_redistributable_eval_runs" ON eval_runs
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM ingestion_batches ib WHERE ib.id = eval_runs.batch_id)
        AND EXISTS (SELECT 1 FROM model_versions mv WHERE mv.id = eval_runs.model_version_id)
        AND EXISTS (
            SELECT 1 FROM source_snapshots ss
            WHERE ss.id = eval_runs.snapshot_id AND ss.redistribution_allowed = TRUE
        )
    );

CREATE POLICY "public_read_redistributable_results" ON benchmark_results
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM eval_runs er
            JOIN source_snapshots ss ON ss.id = er.snapshot_id
            WHERE er.id = benchmark_results.eval_run_id AND ss.redistribution_allowed = TRUE
        )
    );

CREATE POLICY "public_read_redistributable_prices" ON model_deployment_prices
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM source_snapshots ss
            WHERE ss.id = model_deployment_prices.snapshot_id AND ss.redistribution_allowed = TRUE
        )
        AND EXISTS (SELECT 1 FROM model_deployments md WHERE md.id = model_deployment_prices.deployment_id)
    );

CREATE POLICY "public_read_eligible_task_fit_summaries" ON task_fit_summaries
    FOR SELECT USING (
        reviewed_by_human
        AND EXISTS (SELECT 1 FROM ingestion_batches ib WHERE ib.id = task_fit_summaries.batch_id)
        AND bench_private.summary_has_public_evidence(id)
    );

CREATE POLICY "public_read_redistributable_task_fit_evidence" ON task_fit_evidence
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM task_fit_summaries tfs WHERE tfs.id = task_fit_evidence.summary_id)
    );

-- ----------------------------------------------------------------------------
-- 9. PUBLIC SECURITY-INVOKER VIEWS FOR FAST FRONTEND / API QUERIES
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public_models_catalog
WITH (security_invoker = true) AS
SELECT
    m.slug AS model_slug,
    m.name AS model_name,
    p.slug AS provider_slug,
    p.name AS provider_name,
    mod.slug AS modality_slug,
    m.access_type,
    m.weights_license,
    l.commercial_allowed AS weights_commercial_allowed,
    m.lifecycle_status,
    mv.slug AS version_slug,
    mv.context_window,
    mv.max_output_tokens,
    mv.total_params_b,
    mv.active_params_b,
    CASE
        WHEN mv.total_params_b IS NULL THEN NULL
        WHEN mv.total_params_b <= 14.0 THEN 'ideal_16gb'
        WHEN mv.total_params_b <= 15.0 THEN 'borderline_16gb'
        ELSE 'exceeds_16gb'
    END AS local_16gb_tier
FROM models m
JOIN providers p ON p.id = m.provider_id
JOIN modalities mod ON mod.id = m.primary_modality_id
LEFT JOIN licenses l ON l.slug = m.weights_license
JOIN model_versions mv ON mv.model_id = m.id AND mv.is_current = TRUE;

CREATE OR REPLACE VIEW public_leaderboard_results
WITH (security_invoker = true) AS
SELECT
    b.slug AS benchmark_slug,
    bv.slug AS benchmark_version_slug,
    ep.slug AS protocol_slug,
    ep.provenance_tier,
    mv.slug AS model_version_slug,
    met.slug AS metric_slug,
    met.unit,
    met.higher_is_better,
    br.metric_value,
    br.ci_lower,
    br.ci_upper,
    br.sample_size,
    er.evaluated_at,
    ss.source_slug,
    ss.attribution_text
FROM benchmark_results br
JOIN eval_runs er ON er.id = br.eval_run_id
JOIN source_snapshots ss ON ss.id = er.snapshot_id
JOIN evaluation_protocols ep ON ep.id = er.protocol_id
JOIN benchmark_versions bv ON bv.id = ep.benchmark_version_id
JOIN benchmarks b ON b.id = bv.benchmark_id
JOIN model_versions mv ON mv.id = er.model_version_id
JOIN metrics met ON met.id = br.metric_id
WHERE br.is_missing = FALSE AND br.metric_value IS NOT NULL;

REVOKE ALL ON public_models_catalog, public_leaderboard_results FROM PUBLIC, anon, authenticated, bench_catalog_reader;
GRANT SELECT ON public_models_catalog, public_leaderboard_results TO anon, authenticated, bench_catalog_reader;

