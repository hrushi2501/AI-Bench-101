from __future__ import annotations

import os
from contextlib import nullcontext
from dataclasses import replace
from typing import Any

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from ingest import ingest_pilot

PILOT_TABLES = (
    "models",
    "source_snapshots",
    "ingestion_batches",
    "ingestion_batch_snapshots",
    "eval_runs",
    "benchmark_results",
    "task_fit_summaries",
    "task_fit_evidence",
)


def _pilot_fingerprints(conn: psycopg.Connection[tuple[Any, ...]]) -> list[object]:
    query = sql.SQL(
        "SELECT md5(string_agg(to_jsonb(t)::text, '' ORDER BY to_jsonb(t)::text)) FROM public.{} t"
    )
    return [conn.execute(query.format(sql.Identifier(table))).fetchone() for table in PILOT_TABLES]


def test_pub_01_pilot_replay_and_failed_publish_rollback(monkeypatch: pytest.MonkeyPatch) -> None:
    dsn = os.environ.get("BENCH_TEST_INGEST_DSN")
    if not dsn:
        pytest.skip("BENCH_TEST_INGEST_DSN requires disposable, freshly seeded PostgreSQL")

    details = conninfo_to_dict(dsn)
    assert details.get("host") == "127.0.0.1" and details.get("dbname") == "bench101"
    assert details.keys() <= {"host", "dbname", "port", "user", "password"}

    with psycopg.connect(dsn, hostaddr="127.0.0.1", connect_timeout=5) as conn:
        try:
            assert conn.execute("SELECT count(*) FROM ingestion_batches").fetchone() == (0,)
            assert conn.execute("SELECT count(*) FROM models WHERE is_published").fetchone() == (0,)

            def use_fixture_connection(
                url: str,
            ) -> nullcontext[psycopg.Connection[tuple[Any, ...]]]:
                assert url == dsn
                # The production transaction becomes a savepoint inside this fixture.
                return nullcontext(conn)

            monkeypatch.setattr(ingest_pilot.psycopg, "connect", use_fixture_connection)
            records = ingest_pilot.load_and_validate_pilot_records()
            summaries = ingest_pilot.load_and_validate_summaries()
            archives, count = ingest_pilot.archive_to_mongodb(None, "unused", records)

            first = ingest_pilot.ingest_to_postgres(dsn, archives, records, summaries, count)
            assert first.ingestion_batches == 1
            assert first.benchmark_results == len(records)
            assert first.task_fit_evidence == len(summaries)
            published = _pilot_fingerprints(conn)
            replay = ingest_pilot.ingest_to_postgres(dsn, archives, records, summaries, count)
            assert replay == first
            assert _pilot_fingerprints(conn) == published

            source = next(iter(archives))
            changed_archives = {
                **archives,
                source: replace(archives[source], sha256_checksum="f" * 64),
            }
            invalid_summary = summaries[-1].model_copy(
                update={"model_version_slug": "unknown-pub-01-version"}
            )
            with pytest.raises(KeyError, match="Seeded model_version not found"):
                ingest_pilot.ingest_to_postgres(
                    dsn, changed_archives, records, [*summaries, invalid_summary], count
                )
            assert _pilot_fingerprints(conn) == published
        finally:
            conn.rollback()
