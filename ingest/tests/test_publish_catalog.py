import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg import IsolationLevel
from psycopg.conninfo import conninfo_to_dict
from psycopg.errors import SerializationFailure
from pydantic import ValidationError

from ingest.publish_catalog import Approval, publication_key

BATCH_A = UUID(int=1)
BATCH_B = UUID(int=2)


def test_replay_key_canonicalizes_batch_order_and_duplicates() -> None:
    original = Approval(expected_generation=4, batch_ids=[BATCH_A, BATCH_B], alias_ids=[])
    replay = Approval(expected_generation=4, batch_ids=[BATCH_B, BATCH_A, BATCH_B], alias_ids=[])
    assert publication_key(original) == publication_key(replay)
    assert publication_key(original) != publication_key(
        Approval(expected_generation=5, batch_ids=[BATCH_A, BATCH_B], alias_ids=[])
    )


def test_approval_requires_an_explicit_nonempty_batch_set() -> None:
    with pytest.raises(ValidationError):
        Approval(expected_generation=0, batch_ids=[], alias_ids=[])


def test_only_one_concurrent_publisher_can_activate_a_generation() -> None:
    reader_dsn = os.getenv("BENCH_TEST_INGEST_DSN")
    publisher_dsn = os.getenv("BENCH_PUBLISHER_DATABASE_URL")
    if not reader_dsn or not publisher_dsn:
        pytest.skip("Requires the disposable PostgreSQL publisher fixture")

    targets = [conninfo_to_dict(dsn) for dsn in (reader_dsn, publisher_dsn)]
    for target in targets:
        assert target.get("host") == "127.0.0.1", "Use a disposable loopback database"
    assert targets[0].get("dbname") == targets[1].get("dbname")
    assert targets[0].get("port") == targets[1].get("port")

    with psycopg.connect(reader_dsn) as admin:
        generation_row = admin.execute(
            "SELECT generation FROM bench_publication.active WHERE singleton"
        ).fetchone()
        batch_row = admin.execute(
            "SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa'"
        ).fetchone()
        assert generation_row is not None and batch_row is not None
        generation = int(generation_row[0])
        batch_id = batch_row[0]

    keys = [f"race:{uuid4()}", f"race:{uuid4()}"]
    ready = Barrier(2)

    def capture(key: str) -> str:
        try:
            with psycopg.connect(publisher_dsn, connect_timeout=5) as conn:
                conn.isolation_level = IsolationLevel.REPEATABLE_READ
                conn.execute("SET LOCAL statement_timeout = '10s'")
                conn.execute("SELECT current_user")
                ready.wait(timeout=10)
                row = conn.execute(
                    "SELECT bench_publication.capture(%s, %s, ARRAY[]::uuid[], %s::uuid[])",
                    (key, generation, [batch_id]),
                ).fetchone()
                assert row is not None
                return str(row[0])
        except SerializationFailure:
            return "stale"

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(capture, keys))
    assert results.count("stale") == 1
    release = next(result for result in results if result != "stale")
    with psycopg.connect(reader_dsn) as admin:
        assert admin.execute(
            "SELECT release_id::text, generation FROM bench_publication.active WHERE singleton"
        ).fetchone() == (release, generation + 1)
        assert admin.execute(
            "SELECT count(*) FROM bench_publication.releases WHERE request_key = ANY(%s)",
            (keys,),
        ).fetchone() == (1,)
