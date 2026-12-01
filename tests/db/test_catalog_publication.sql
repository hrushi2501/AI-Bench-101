BEGIN ISOLATION LEVEL REPEATABLE READ;

UPDATE public.models SET is_published = true WHERE slug = 'gpt-5-4';
INSERT INTO public.model_aliases (model_version_id, source_name, raw_identifier)
SELECT v.id, 'qa-publication', 'fixture literal %_ alias'
FROM public.model_versions v JOIN public.models m ON m.id = v.model_id
WHERE m.slug = 'gpt-5-4' AND v.is_current;

DO $$
DECLARE
    alias_ids uuid[];
    first_release uuid;
BEGIN
    SELECT array_agg(id) INTO alias_ids FROM public.model_aliases WHERE source_name = 'qa-publication';
    first_release := bench_publication.capture('qa-one', 0, alias_ids, ARRAY[(SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa')]);
    IF bench_publication.capture('qa-one', 0, alias_ids, ARRAY[(SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa')]) <> first_release
       OR (SELECT generation FROM bench_publication.active) <> 1 THEN
        RAISE EXCEPTION 'Replay changed the publication';
    END IF;
    BEGIN
        PERFORM bench_publication.capture('qa-invalid', 1, ARRAY[gen_random_uuid()], ARRAY[(SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa')]);
        RAISE EXCEPTION 'An invalid alias was accepted' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Approved alias must name a current published release' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM bench_publication.capture('qa-invalid-batch', 1, ARRAY[]::uuid[], ARRAY[gen_random_uuid()]);
        RAISE EXCEPTION 'An invalid batch was accepted' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Approved batches must exist and be published' THEN RAISE; END IF;
    END;
    IF EXISTS (SELECT FROM bench_publication.releases WHERE request_key IN ('qa-invalid', 'qa-invalid-batch')) THEN
        RAISE EXCEPTION 'Failed capture left a release';
    END IF;
END
$$;

SET LOCAL ROLE bench_catalog_reader;
DO $$
BEGIN
    IF (SELECT count(*) FROM bench_publication.search_models(1, '%_', NULL, 20)) <> 1
       OR EXISTS (SELECT FROM bench_publication.search_models(1, '%_', 'gpt-5-4', 20))
       OR EXISTS (SELECT FROM bench_publication.search_models(1, '%_', NULL, 20, 'audio'))
       OR (SELECT count(*) FROM bench_publication.search_models(1, '%_', NULL, 20, 'llms', 'openai', 'api_closed')) <> 1 THEN
        RAISE EXCEPTION 'Alias search or keyset pagination is incorrect';
    END IF;
    IF (SELECT count(*) FROM bench_publication.active_summaries
        WHERE model_slug = 'split-alpha' AND summary->>'bestSupportedSummary' = 'Fixture grounded strength') <> 1 THEN
        RAISE EXCEPTION 'Reviewed fixture summary was not captured';
    END IF;
    IF has_table_privilege(current_user, 'bench_publication.aliases', 'SELECT')
       OR has_function_privilege(current_user, 'bench_publication.capture(text,bigint,uuid[],uuid[])', 'EXECUTE') THEN
        RAISE EXCEPTION 'Catalog reader has a private publication privilege';
    END IF;
END
$$;
RESET ROLE;

DO $$
BEGIN
    IF (SELECT count(*) FROM bench_publication.active_results WHERE source_slug = 'split-qa-public') <> 2
       OR EXISTS (SELECT FROM bench_publication.active_results WHERE source_slug = 'split-qa-restricted') THEN
        RAISE EXCEPTION 'Snapshot evidence eligibility was not preserved';
    END IF;
END
$$;

DO $$
DECLARE
    source_id uuid;
BEGIN
    SELECT id INTO STRICT source_id FROM public.source_snapshots WHERE source_slug = 'split-qa-public';
    IF bench_publication.withdraw_source(source_id, 1) <> 2 THEN
        RAISE EXCEPTION 'Withdrawal did not advance the generation';
    END IF;
    IF EXISTS (SELECT FROM bench_publication.active_results WHERE source_slug = 'split-qa-public')
       OR EXISTS (SELECT FROM bench_publication.active_summaries WHERE model_slug = 'split-alpha') THEN
        RAISE EXCEPTION 'A withdrawn source is visible in the active results';
    END IF;
END
$$;

UPDATE public.models SET name = 'Changed after publication' WHERE slug = 'gpt-5-4';
DO $$
BEGIN
    IF EXISTS (SELECT FROM bench_publication.active_models WHERE model_name = 'Changed after publication') THEN
        RAISE EXCEPTION 'Existing snapshot changed with live input';
    END IF;
    PERFORM bench_publication.capture('qa-two', 2, ARRAY[]::uuid[], ARRAY[(SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa')]);
    BEGIN
        PERFORM bench_publication.search_models(1, NULL, 'gpt-5-4', 20);
        RAISE EXCEPTION 'Stale generation was accepted';
    EXCEPTION WHEN serialization_failure THEN
        NULL;
    END;
    BEGIN
        PERFORM bench_publication.restore(
            (SELECT id FROM bench_publication.releases WHERE request_key = 'qa-one'), 3
        );
        RAISE EXCEPTION 'Restore admitted withdrawn evidence';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Release is no longer eligible for activation' THEN RAISE; END IF;
    END;
    IF EXISTS (SELECT FROM bench_publication.search_models(3, '%_', NULL, 20)) THEN
        RAISE EXCEPTION 'Unapproved alias became visible';
    END IF;
END
$$;

SELECT set_config('bench.test_batch', (ARRAY[(SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa')])[1]::text, true);
SET LOCAL ROLE bench_publication_publisher;
DO $$
BEGIN
    IF has_table_privilege(current_user, 'bench_publication.results', 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(current_user, 'public.models', 'INSERT,UPDATE,DELETE')
       OR has_function_privilege(current_user, 'bench_publication.restore(uuid,bigint)', 'EXECUTE')
       OR has_function_privilege(current_user, 'bench_publication.withdraw_source(uuid,bigint)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Publisher was granted unnecessary privileges';
    END IF;
    PERFORM bench_publication.capture('qa-three', 3, ARRAY[]::uuid[], ARRAY[current_setting('bench.test_batch')::uuid]);
END
$$;
RESET ROLE;

DO $$
BEGIN
    IF bench_publication.restore(
        (SELECT id FROM bench_publication.releases WHERE request_key = 'qa-two'), 4
    ) <> 5 THEN
        RAISE EXCEPTION 'Eligible rollback did not create a fresh generation';
    END IF;
END
$$;
ROLLBACK;
