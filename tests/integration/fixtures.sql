-- Run once against a disposable database after the reviewed schema and seeds 01–03.
BEGIN;

INSERT INTO models (provider_id, primary_modality_id, slug, name, access_type, is_published)
SELECT p.id, mo.id, fixture.slug, fixture.name, 'api_closed', fixture.published
FROM providers p
CROSS JOIN modalities mo
CROSS JOIN (VALUES
    ('split-alpha', 'Split Alpha', true),
    ('split-beta', 'Split Beta', true),
    ('split-unpublished', 'Split Unpublished', false)
) AS fixture(slug, name, published)
WHERE p.slug = 'openai' AND mo.slug = 'llms';

INSERT INTO model_versions (model_id, slug, version_label)
SELECT id, slug || '-v1', 'v1'
FROM models
WHERE slug IN ('split-alpha', 'split-beta', 'split-unpublished');

INSERT INTO source_snapshots
    (source_slug, source_url, license_slug, redistribution_allowed, attribution_text, sha256_checksum)
VALUES
    ('split-qa-public', 'https://evidence.example/split-public', 'CC0-1.0', true, 'Synthetic CI evidence', repeat('a', 64)),
    ('split-qa-restricted', 'https://evidence.example/split-restricted', 'Proprietary', false, 'Synthetic restricted evidence', repeat('b', 64));

INSERT INTO ingestion_batches (idempotency_key, pipeline_name, pipeline_version, status, published_at)
VALUES ('split-qa', 'split-service-fixture', '1', 'published', now());

WITH new_runs AS (
    INSERT INTO eval_runs (protocol_id, model_version_id, snapshot_id, batch_id, evaluated_at)
    SELECT ep.id, mv.id, ss.id, ib.id, DATE '2026-01-01'
    FROM evaluation_protocols ep
    CROSS JOIN model_versions mv
    CROSS JOIN source_snapshots ss
    CROSS JOIN ingestion_batches ib
    WHERE ep.slug = 'bfcl-v4-2026-04-standard'
        AND mv.slug IN ('split-alpha-v1', 'split-beta-v1', 'split-unpublished-v1')
        AND ss.source_slug IN ('split-qa-public', 'split-qa-restricted')
        AND ib.idempotency_key = 'split-qa'
    RETURNING id, model_version_id, snapshot_id
)
INSERT INTO benchmark_results (eval_run_id, metric_id, metric_value, is_primary)
SELECT nr.id, me.id, CASE
    WHEN ss.source_slug = 'split-qa-restricted' THEN 100
    WHEN mv.slug = 'split-alpha-v1' THEN 90
    ELSE 80
END, true
FROM new_runs nr
JOIN model_versions mv ON mv.id = nr.model_version_id
JOIN source_snapshots ss ON ss.id = nr.snapshot_id
CROSS JOIN metrics me
WHERE me.slug = 'accuracy_pct';

WITH new_summary AS (
    INSERT INTO task_fit_summaries (
        model_version_id, task_category_id, batch_id, best_supported_summary,
        tradeoffs_summary, limits_summary, confidence_level, reviewed_by_human
    )
    SELECT v.id, t.id, b.id, 'Fixture grounded strength', 'Fixture tradeoff', 'Fixture limit', 'high', true
    FROM model_versions v
    CROSS JOIN task_categories t
    CROSS JOIN ingestion_batches b
    WHERE v.slug = 'split-alpha-v1' AND t.slug = 'function_tool_calling' AND b.idempotency_key = 'split-qa'
    RETURNING id, model_version_id
)
INSERT INTO task_fit_evidence (summary_id, result_id, evidence_role)
SELECT s.id, br.id, 'strength'
FROM new_summary s
JOIN eval_runs er ON er.model_version_id = s.model_version_id
JOIN source_snapshots ss ON ss.id = er.snapshot_id AND ss.source_slug = 'split-qa-public'
JOIN benchmark_results br ON br.eval_run_id = er.id;

COMMIT;
