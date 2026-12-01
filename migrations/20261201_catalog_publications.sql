-- Independent of the legacy views so older application revisions can still run.
CREATE SCHEMA bench_publication;
REVOKE ALL ON SCHEMA bench_publication FROM PUBLIC, anon, authenticated;

CREATE TABLE bench_publication.releases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_key text NOT NULL UNIQUE CHECK (length(request_key) BETWEEN 1 AND 200),
    approved_aliases uuid[] NOT NULL,
    approved_batches uuid[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bench_publication.active (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    release_id uuid REFERENCES bench_publication.releases(id),
    generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0)
);
INSERT INTO bench_publication.active DEFAULT VALUES;

CREATE TABLE bench_publication.models AS
SELECT NULL::uuid AS release_id, c.*
FROM public.public_models_catalog c
WITH NO DATA;
ALTER TABLE bench_publication.models
    ADD PRIMARY KEY (release_id, model_slug),
    ADD UNIQUE (release_id, version_slug),
    ADD FOREIGN KEY (release_id) REFERENCES bench_publication.releases(id);

CREATE TABLE bench_publication.aliases (
    release_id uuid NOT NULL,
    model_slug text NOT NULL,
    alias text NOT NULL,
    PRIMARY KEY (release_id, model_slug, alias),
    FOREIGN KEY (release_id, model_slug)
        REFERENCES bench_publication.models(release_id, model_slug)
);

CREATE TABLE bench_publication.results AS
SELECT NULL::uuid AS release_id, br.id AS result_id, er.snapshot_id, er.batch_id,
       ss.source_url, br.is_primary, b.slug AS benchmark_slug,
       bv.slug AS benchmark_version_slug, ep.slug AS protocol_slug, ep.provenance_tier,
       mv.slug AS model_version_slug, met.slug AS metric_slug, met.unit, met.higher_is_better,
       br.metric_value, br.ci_lower, br.ci_upper, br.sample_size, er.evaluated_at,
       ss.source_slug, ss.attribution_text
FROM public.benchmark_results br
JOIN public.eval_runs er ON er.id = br.eval_run_id
JOIN public.source_snapshots ss ON ss.id = er.snapshot_id
JOIN public.evaluation_protocols ep ON ep.id = er.protocol_id
JOIN public.benchmark_versions bv ON bv.id = ep.benchmark_version_id
JOIN public.benchmarks b ON b.id = bv.benchmark_id
JOIN public.model_versions mv ON mv.id = er.model_version_id
JOIN public.metrics met ON met.id = br.metric_id
WITH NO DATA;
ALTER TABLE bench_publication.results
    ADD PRIMARY KEY (release_id, result_id),
    ALTER COLUMN snapshot_id SET NOT NULL,
    ALTER COLUMN batch_id SET NOT NULL,
    ADD FOREIGN KEY (release_id, model_version_slug)
        REFERENCES bench_publication.models(release_id, version_slug);
CREATE INDEX publication_results_by_model
    ON bench_publication.results (release_id, model_version_slug, evaluated_at DESC, result_id);

CREATE TABLE bench_publication.summaries (
    release_id uuid NOT NULL,
    summary_id uuid NOT NULL,
    model_slug text NOT NULL,
    batch_id uuid NOT NULL,
    generated_at timestamptz NOT NULL,
    result_ids uuid[] NOT NULL CHECK (cardinality(result_ids) > 0),
    summary jsonb NOT NULL,
    PRIMARY KEY (release_id, summary_id),
    FOREIGN KEY (release_id, model_slug) REFERENCES bench_publication.models(release_id, model_slug)
);
CREATE INDEX publication_summaries_by_model
    ON bench_publication.summaries (release_id, model_slug, generated_at DESC, summary_id);

-- Capture has fixed projections and eligibility checks. Publisher members get only this operation.
CREATE FUNCTION bench_publication.capture(
    request_key text, expected_generation bigint, alias_ids uuid[], batch_ids uuid[]
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    current_generation bigint;
    captured_id uuid;
    existing_aliases uuid[];
    selected_batches uuid[];
BEGIN
    IF current_setting('transaction_isolation') = 'read committed' THEN
        RAISE EXCEPTION 'Capture requires a repeatable read or serializable transaction';
    END IF;
    IF capture.alias_ids IS NULL OR array_position(capture.alias_ids, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'Explicit approved alias IDs are required';
    END IF;
    SELECT array(SELECT DISTINCT id FROM unnest(capture.alias_ids) AS ids(id) ORDER BY id)
    INTO existing_aliases;
    IF capture.batch_ids IS NULL OR cardinality(capture.batch_ids) = 0
       OR array_position(capture.batch_ids, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'Explicit approved batch IDs are required';
    END IF;
    SELECT array(SELECT DISTINCT id FROM unnest(capture.batch_ids) AS ids(id) ORDER BY id)
    INTO selected_batches;
    SELECT generation INTO STRICT current_generation
    FROM bench_publication.active WHERE singleton FOR UPDATE;

    SELECT r.id INTO captured_id
    FROM bench_publication.releases r
    WHERE r.request_key = capture.request_key AND r.approved_aliases = existing_aliases
      AND r.approved_batches = selected_batches;
    IF FOUND THEN
        RETURN captured_id;
    END IF;
    IF current_generation IS DISTINCT FROM capture.expected_generation THEN
        RAISE EXCEPTION 'Catalog generation changed' USING ERRCODE = '40001';
    END IF;

    IF (SELECT count(*) FROM public.ingestion_batches
        WHERE status = 'published' AND id = ANY(selected_batches)) <> cardinality(selected_batches) THEN
        RAISE EXCEPTION 'Approved batches must exist and be published';
    END IF;

    INSERT INTO bench_publication.releases (request_key, approved_aliases, approved_batches)
    VALUES (capture.request_key, existing_aliases, selected_batches)
    RETURNING id INTO captured_id;

    INSERT INTO bench_publication.models
    SELECT captured_id, c.*
    FROM public.public_models_catalog c
    JOIN public.models m ON m.slug = c.model_slug AND m.is_published;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cannot activate an empty catalog';
    END IF;

    IF EXISTS (
        SELECT 1 FROM unnest(existing_aliases) AS ids(id)
        WHERE NOT EXISTS (
            SELECT 1 FROM public.model_aliases a
            JOIN public.model_versions v ON v.id = a.model_version_id
            JOIN bench_publication.models m ON m.release_id = captured_id AND m.version_slug = v.slug
            WHERE a.id = ids.id AND length(btrim(a.raw_identifier)) BETWEEN 1 AND 200
        )
    ) THEN
        RAISE EXCEPTION 'Approved alias must name a current published release';
    END IF;

    INSERT INTO bench_publication.aliases
    SELECT DISTINCT captured_id, m.model_slug, btrim(a.raw_identifier)
    FROM public.model_aliases a
    JOIN public.model_versions v ON v.id = a.model_version_id
    JOIN bench_publication.models m ON m.release_id = captured_id AND m.version_slug = v.slug
    WHERE a.id = ANY(existing_aliases);

    INSERT INTO bench_publication.results
    SELECT captured_id, br.id, er.snapshot_id, er.batch_id, ss.source_url, br.is_primary,
           b.slug, bv.slug, ep.slug, ep.provenance_tier, m.version_slug, met.slug, met.unit,
           met.higher_is_better, br.metric_value, br.ci_lower, br.ci_upper, br.sample_size,
           er.evaluated_at, ss.source_slug, ss.attribution_text
    FROM public.benchmark_results br
    JOIN public.eval_runs er ON er.id = br.eval_run_id
    JOIN public.ingestion_batches ib ON ib.id = er.batch_id AND ib.status = 'published'
    JOIN public.source_snapshots ss ON ss.id = er.snapshot_id AND ss.redistribution_allowed
    JOIN public.evaluation_protocols ep ON ep.id = er.protocol_id
    JOIN public.benchmark_versions bv ON bv.id = ep.benchmark_version_id
    JOIN public.benchmarks b ON b.id = bv.benchmark_id
    JOIN public.model_versions mv ON mv.id = er.model_version_id
    JOIN bench_publication.models m ON m.release_id = captured_id AND m.version_slug = mv.slug
    JOIN public.metrics met ON met.id = br.metric_id
    WHERE er.batch_id = ANY(selected_batches) AND NOT br.is_missing AND br.metric_value IS NOT NULL;

    INSERT INTO bench_publication.summaries
    SELECT captured_id, t.id, m.model_slug, t.batch_id, t.generated_at,
           array_agg(e.result_id ORDER BY e.result_id, e.evidence_role),
           jsonb_build_object(
               'id', t.id, 'bestSupportedSummary', t.best_supported_summary,
               'tradeoffsSummary', t.tradeoffs_summary, 'limitsSummary', t.limits_summary,
               'confidenceLevel', t.confidence_level, 'generatedAt', t.generated_at,
               'reviewedByHuman', t.reviewed_by_human,
               'evidence', jsonb_agg(jsonb_build_object(
                   'resultId', r.result_id, 'evidenceRole', e.evidence_role,
                   'benchmarkSlug', r.benchmark_slug, 'benchmarkVersionSlug', r.benchmark_version_slug,
                   'protocolSlug', r.protocol_slug, 'provenanceTier', r.provenance_tier,
                   'metricSlug', r.metric_slug, 'unit', r.unit, 'higherIsBetter', r.higher_is_better,
                   'metricValue', r.metric_value, 'ciLower', r.ci_lower, 'ciUpper', r.ci_upper,
                   'sampleSize', r.sample_size, 'evaluatedAt', r.evaluated_at, 'sourceSlug', r.source_slug,
                   'sourceUrl', r.source_url, 'sourceVersion', ss.source_version,
                   'licenseSlug', ss.license_slug, 'attributionText', r.attribution_text
               ) ORDER BY e.evidence_role, r.benchmark_slug, e.result_id)
           )
    FROM public.task_fit_summaries t
    JOIN public.ingestion_batches ib ON ib.id = t.batch_id AND ib.status = 'published'
    JOIN public.model_versions v ON v.id = t.model_version_id
    JOIN bench_publication.models m ON m.release_id = captured_id AND m.version_slug = v.slug
    JOIN public.task_fit_evidence e ON e.summary_id = t.id
    LEFT JOIN bench_publication.results r
      ON r.release_id = captured_id AND r.result_id = e.result_id AND r.model_version_slug = m.version_slug
    LEFT JOIN public.source_snapshots ss ON ss.id = r.snapshot_id
    WHERE t.reviewed_by_human AND t.batch_id = ANY(selected_batches)
    GROUP BY t.id, m.model_slug
    HAVING count(r.result_id) = count(*);

    UPDATE bench_publication.active
    SET release_id = captured_id, generation = generation + 1 WHERE singleton;
    RETURN captured_id;
END
$$;

-- These operations share the activation lock so one generation cannot be reused.
CREATE FUNCTION bench_publication.withdraw_source(source_id uuid, expected_generation bigint)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    current_generation bigint;
BEGIN
    SELECT generation INTO STRICT current_generation
    FROM bench_publication.active WHERE singleton FOR UPDATE;
    IF current_generation IS DISTINCT FROM expected_generation THEN
        RAISE EXCEPTION 'Catalog generation changed' USING ERRCODE = '40001';
    END IF;

    UPDATE public.source_snapshots
    SET redistribution_allowed = false
    WHERE id = source_id AND redistribution_allowed;
    IF FOUND THEN
        UPDATE bench_publication.active
        SET generation = generation + 1 WHERE singleton
        RETURNING generation INTO current_generation;
    END IF;
    RETURN current_generation;
END
$$;

CREATE FUNCTION bench_publication.restore(target_release uuid, expected_generation bigint)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    current_generation bigint;
    current_release uuid;
BEGIN
    IF current_setting('transaction_isolation') = 'read committed' THEN
        RAISE EXCEPTION 'Restore requires a repeatable read or serializable transaction';
    END IF;
    SELECT generation, release_id INTO STRICT current_generation, current_release
    FROM bench_publication.active WHERE singleton FOR UPDATE;
    IF current_generation IS DISTINCT FROM expected_generation THEN
        RAISE EXCEPTION 'Catalog generation changed' USING ERRCODE = '40001';
    END IF;
    IF target_release IS NULL
       OR NOT EXISTS (SELECT FROM bench_publication.releases WHERE id = target_release)
       OR EXISTS (
           SELECT 1 FROM bench_publication.results r
           LEFT JOIN public.source_snapshots ss ON ss.id = r.snapshot_id AND ss.redistribution_allowed
           LEFT JOIN public.ingestion_batches ib ON ib.id = r.batch_id AND ib.status = 'published'
           WHERE r.release_id = target_release AND (ss.id IS NULL OR ib.id IS NULL)
       )
       OR EXISTS (
           SELECT 1 FROM bench_publication.summaries s
           LEFT JOIN public.ingestion_batches ib ON ib.id = s.batch_id AND ib.status = 'published'
           WHERE s.release_id = target_release AND ib.id IS NULL
       )
       OR EXISTS (
           SELECT 1 FROM bench_publication.models m
           LEFT JOIN public.models live ON live.slug = m.model_slug AND live.is_published
           WHERE m.release_id = target_release AND live.id IS NULL
       ) THEN
        RAISE EXCEPTION 'Release is no longer eligible for activation';
    END IF;
    IF current_release = target_release THEN
        RETURN current_generation;
    END IF;

    UPDATE bench_publication.active
    SET release_id = target_release, generation = generation + 1 WHERE singleton
    RETURNING generation INTO current_generation;
    RETURN current_generation;
END
$$;

-- No direct reader grants to snapshot storage or raw aliases. The views expose
-- only the active generation, with live eligibility checks for rights withdrawal.
CREATE VIEW bench_publication.active_models AS
SELECT a.generation, m.*
FROM bench_publication.active a
JOIN bench_publication.models m ON m.release_id = a.release_id
JOIN public.models live ON live.slug = m.model_slug AND live.is_published;

CREATE VIEW bench_publication.active_results AS
SELECT a.generation, r.*
FROM bench_publication.active_models a
JOIN bench_publication.results r ON r.release_id = a.release_id AND r.model_version_slug = a.version_slug
JOIN public.source_snapshots ss ON ss.id = r.snapshot_id AND ss.redistribution_allowed
JOIN public.ingestion_batches ib ON ib.id = r.batch_id AND ib.status = 'published';

CREATE VIEW bench_publication.active_summaries AS
SELECT a.generation, s.model_slug, s.summary_id, s.generated_at, s.summary
FROM bench_publication.active_models a
JOIN bench_publication.summaries s ON s.release_id = a.release_id AND s.model_slug = a.model_slug
JOIN public.ingestion_batches ib ON ib.id = s.batch_id AND ib.status = 'published'
WHERE NOT EXISTS (
    SELECT 1 FROM unnest(s.result_ids) AS e(result_id)
    WHERE NOT EXISTS (
        SELECT 1 FROM bench_publication.active_results r
        WHERE r.release_id = s.release_id AND r.result_id = e.result_id
    )
);

CREATE FUNCTION bench_publication.search_models(
    expected_generation bigint, query text, after_slug text, page_size integer,
    modality text DEFAULT NULL, provider text DEFAULT NULL,
    access_type_filter text DEFAULT NULL, local_tier text DEFAULT NULL
)
RETURNS SETOF bench_publication.active_models
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF page_size IS NULL OR page_size NOT BETWEEN 1 AND 51 OR length(query) > 80
       OR (after_slug IS NOT NULL AND expected_generation IS NULL) THEN
        RAISE EXCEPTION 'Invalid catalog page' USING ERRCODE = '22023';
    END IF;
    IF expected_generation IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM bench_publication.active WHERE singleton AND generation = expected_generation
    ) THEN
        RAISE EXCEPTION 'Catalog generation changed' USING ERRCODE = '40001';
    END IF;

    RETURN QUERY
    SELECT m.* FROM bench_publication.active_models m
    WHERE (after_slug IS NULL OR m.model_slug > after_slug)
      AND (modality IS NULL OR m.modality_slug = modality)
      AND (provider IS NULL OR m.provider_slug = provider)
      AND (access_type_filter IS NULL OR m.access_type = access_type_filter)
      AND (local_tier IS NULL OR m.local_16gb_tier = local_tier)
      AND (query IS NULL OR strpos(lower(m.model_name), lower(query)) > 0
           OR strpos(lower(m.model_slug), lower(query)) > 0 OR EXISTS (
               SELECT 1 FROM bench_publication.aliases a
               WHERE a.release_id = m.release_id AND a.model_slug = m.model_slug
                 AND strpos(lower(a.alias), lower(query)) > 0
           ))
    ORDER BY m.model_slug LIMIT page_size;
END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA bench_publication FROM PUBLIC, anon, authenticated, bench_catalog_reader;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA bench_publication FROM PUBLIC, anon, authenticated, bench_catalog_reader;
GRANT USAGE ON SCHEMA bench_publication TO bench_catalog_reader;
GRANT SELECT ON bench_publication.active, bench_publication.active_models, bench_publication.active_results,
    bench_publication.active_summaries
    TO bench_catalog_reader;
GRANT EXECUTE ON FUNCTION bench_publication.search_models(bigint, text, text, integer, text, text, text, text)
    TO bench_catalog_reader;

CREATE ROLE bench_publication_publisher NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA bench_publication TO bench_publication_publisher;
GRANT EXECUTE ON FUNCTION bench_publication.capture(text, bigint, uuid[], uuid[]) TO bench_publication_publisher;
