from __future__ import annotations

import json
import os
from contextlib import nullcontext
from pathlib import Path
from typing import Any

import psycopg
import pytest
from ingest import ingest_v1
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[2]
CANDIDATE_DIR = ROOT / "research" / "inbox" / "next-release-candidate"
STAGING_SAMPLE_PATH = CANDIDATE_DIR / "staging_test_sample.v1.json"

V1_TABLES = (
    "models",
    "source_snapshots",
    "ingestion_batches",
    "ingestion_batch_snapshots",
    "eval_runs",
    "benchmark_results",
)


def _v1_fingerprints(conn: psycopg.Connection[tuple[Any, ...]]) -> list[object]:
    query = sql.SQL(
        "SELECT md5(string_agg(to_jsonb(t)::text, '' ORDER BY to_jsonb(t)::text)) FROM public.{} t"
    )
    return [conn.execute(query.format(sql.Identifier(table))).fetchone() for table in V1_TABLES]


def test_v1_validation_rejects_unresolved_and_duplicate_observations(tmp_path: Path) -> None:
    payload = json.loads(STAGING_SAMPLE_PATH.read_text(encoding="utf-8"))

    # 1. Unresolved model_version (None)
    unresolved = json.loads(json.dumps(payload))
    unresolved["observations"][0]["model_version"] = None
    unresolved_path = tmp_path / "unresolved.v1.json"
    unresolved_path.write_text(json.dumps(unresolved), encoding="utf-8")
    with pytest.raises(ValueError, match="Unresolved canonical model_version"):
        ingest_v1.load_and_validate_v1_submission(unresolved_path)

    # 2. Approved artifact missing license
    bad_rights = json.loads(json.dumps(payload))
    bad_rights["artifact"]["license"] = None
    bad_rights_path = tmp_path / "bad_rights.v1.json"
    bad_rights_path.write_text(json.dumps(bad_rights), encoding="utf-8")
    with pytest.raises(ValidationError):
        ingest_v1.load_and_validate_v1_submission(bad_rights_path)

    # 3. Duplicate observation key
    dup = json.loads(json.dumps(payload))
    dup["observations"].append(dict(dup["observations"][0]))
    dup_path = tmp_path / "dup.v1.json"
    dup_path.write_text(json.dumps(dup), encoding="utf-8")
    with pytest.raises(ValueError, match="Duplicate observation key"):
        ingest_v1.load_and_validate_v1_submission(dup_path)


def test_v1_identity_resolution_rejects_unresolved_and_ambiguous_ids() -> None:
    handoff = ingest_v1.load_and_validate_v1_submission(STAGING_SAMPLE_PATH)
    obs = handoff.submission.observations[0]

    version_slug_map = {"d1-ultra": ingest_v1.uuid.uuid4()}
    alias_map: dict[str, set[ingest_v1.uuid.UUID]] = {}

    # Unresolved model_version
    missing_obs = obs.model_copy(update={"model_version": "model:unknown:missing"})
    with pytest.raises(ValueError, match="Unresolved canonical model_version in DB"):
        ingest_v1._resolve_model_version_id(missing_obs, version_slug_map, alias_map)

    # Ambiguous model_version (maps to 2 distinct model_version_ids)
    ambig_alias_map = {
        "model:liquidai:d1-ultra": {ingest_v1.uuid.uuid4(), ingest_v1.uuid.uuid4()}
    }
    with pytest.raises(ValueError, match="Ambiguous canonical model_version in DB"):
        ingest_v1._resolve_model_version_id(obs, {}, ambig_alias_map)

    # Conflicting raw_model_name alias
    other_id = ingest_v1.uuid.uuid4()
    conflict_alias_map = {
        "model:liquidai:d1-ultra": {version_slug_map["d1-ultra"]},
        "d1-ultra": {other_id},
    }
    with pytest.raises(ValueError, match="Conflicting alias mapping"):
        ingest_v1._resolve_model_version_id(obs, version_slug_map, conflict_alias_map)


def test_v1_import_replay_rollback_and_reader_isolation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    dsn = os.environ.get("BENCH_TEST_INGEST_DSN")
    if not dsn:
        pytest.skip("BENCH_TEST_INGEST_DSN requires disposable, freshly seeded PostgreSQL")

    details = conninfo_to_dict(dsn)
    assert details.get("host") == "127.0.0.1" and details.get("dbname") == "bench101"

    with psycopg.connect(dsn, hostaddr="127.0.0.1", connect_timeout=5) as conn:
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        try:
            # Start an outer transaction so inner `with conn.transaction()` blocks use savepoints.
            assert conn.execute("SELECT count(*) FROM ingestion_batches").fetchone() == (0,)
            def use_fixture_connection(
                url: str,
            ) -> nullcontext[psycopg.Connection[tuple[Any, ...]]]:
                assert url == dsn
                return nullcontext(conn)

            monkeypatch.setattr(ingest_v1.psycopg, "connect", use_fixture_connection)

            handoff = ingest_v1.load_and_validate_v1_submission(STAGING_SAMPLE_PATH)
            first = ingest_v1.ingest_v1_to_postgres(
                dsn=dsn,
                handoff=handoff,
                publish_models=True,
                capture_publication=True,
                conn=conn,
            )
            assert first.observations_processed == 28
            assert first.eval_runs_total == 28
            assert first.benchmark_results_total == 28
            assert len(first.result_ids) == 28
            assert len(set(first.result_ids)) == 28
            assert first.publication_release_id is not None

            fingerprints_after_first = _v1_fingerprints(conn)

            # Exact replay: zero duplicates, identical stable result IDs and release ID
            replay = ingest_v1.ingest_v1_to_postgres(
                dsn=dsn,
                handoff=handoff,
                publish_models=True,
                capture_publication=True,
                conn=conn,
            )
            assert replay.result_ids == first.result_ids
            assert replay.eval_runs_total == 28
            assert replay.benchmark_results_total == 28
            assert replay.publication_release_id == first.publication_release_id
            assert _v1_fingerprints(conn) == fingerprints_after_first

            # Failed import leaves prior publication & tables unchanged
            bad_payload = json.loads(STAGING_SAMPLE_PATH.read_text(encoding="utf-8"))
            bad_payload["observations"][-1]["model_version"] = "model:unknown:bad-model"
            bad_path = tmp_path / "bad_db.v1.json"
            bad_path.write_text(json.dumps(bad_payload), encoding="utf-8")
            bad_handoff = ingest_v1.load_and_validate_v1_submission(bad_path)
            with pytest.raises(ValueError, match="Unresolved canonical model_version in DB"):
                ingest_v1.ingest_v1_to_postgres(
                    dsn=dsn,
                    handoff=bad_handoff,
                    publish_models=True,
                    capture_publication=True,
                    conn=conn,
                )
            assert _v1_fingerprints(conn) == fingerprints_after_first

            # Restricted submission stays out of staged public projection and reader views
            restricted_payload = json.loads(STAGING_SAMPLE_PATH.read_text(encoding="utf-8"))
            restricted_payload["artifact"]["permission"] = "restricted"
            restricted_payload["artifact"]["publisher"] = "Restricted System One Fixture"
            restricted_payload["observations"] = [restricted_payload["observations"][0]]
            restricted_path = tmp_path / "restricted.v1.json"
            restricted_path.write_text(json.dumps(restricted_payload), encoding="utf-8")
            restricted_handoff = ingest_v1.load_and_validate_v1_submission(restricted_path)
            restricted_res = ingest_v1.ingest_v1_to_postgres(
                dsn=dsn,
                handoff=restricted_handoff,
                publish_models=False,
                capture_publication=False,
                conn=conn,
            )
            assert restricted_res.redistribution_allowed is False
            assert restricted_res.observations_processed == 1

            ingest_v1.capture_staged_publication(
                dsn=dsn,
                request_key="v1-stage:with-restricted-batch",
                batch_ids=[first.batch_id, restricted_res.batch_id],
                conn=conn,
            )

            # Verify as bench_catalog_reader
            with conn.transaction():
                conn.execute("SET LOCAL ROLE bench_catalog_reader;")
                active_models = conn.execute(
                    "SELECT count(*) FROM bench_publication.active_models;"
                ).fetchone()
                active_results = conn.execute(
                    "SELECT count(*) FROM bench_publication.active_results;"
                ).fetchone()
                slice_counts = conn.execute(
                    """
                    SELECT protocol_slug, count(*)
                    FROM bench_publication.active_results
                    GROUP BY protocol_slug
                    ORDER BY protocol_slug;
                    """
                ).fetchall()
                restricted_in_pub = conn.execute(
                    """
                    SELECT count(*)
                    FROM bench_publication.active_results
                    WHERE source_slug = 'restricted-system-one-fixture';
                    """
                ).fetchone()
                restricted_in_view = conn.execute(
                    """
                    SELECT count(*)
                    FROM public_leaderboard_results
                    WHERE source_slug = 'restricted-system-one-fixture';
                    """
                ).fetchone()
                assert active_models == (7,)
                assert active_results == (28,)
                assert slice_counts == [
                    ("protocol:systemonebench:text:hosted", 7),
                    ("protocol:systemonebench:text:hosted:lang:ar", 7),
                    ("protocol:systemonebench:text:hosted:lang:en", 7),
                    ("protocol:systemonebench:text:hosted:lang:fr", 7),
                ]
                assert restricted_in_pub == (0,)
                assert restricted_in_view == (0,)
        finally:
            conn.rollback()
