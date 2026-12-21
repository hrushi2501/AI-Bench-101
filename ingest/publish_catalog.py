"""Publish an explicitly approved set of already-published ingestion batches."""

import hashlib
import json
import os
from uuid import UUID

import psycopg
from psycopg import IsolationLevel
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    expected_generation: int = Field(ge=0, lt=2**63)
    batch_ids: list[UUID] = Field(min_length=1, max_length=100)
    alias_ids: list[UUID] = Field(max_length=1000)


def publication_key(approval: Approval) -> str:
    canonical = json.dumps(
        {
            "expected_generation": approval.expected_generation,
            "batch_ids": sorted({str(batch) for batch in approval.batch_ids}),
            "alias_ids": sorted({str(alias) for alias in approval.alias_ids}),
        },
        separators=(",", ":"),
        sort_keys=True,
    )
    return "catalog-approval-v1:" + hashlib.sha256(canonical.encode()).hexdigest()


def main() -> None:
    try:
        approval = Approval.model_validate_json(os.environ["BENCH_PUBLICATION_APPROVAL"])
        dsn = os.environ["BENCH_PUBLISHER_DATABASE_URL"]
    except (KeyError, ValidationError):
        raise SystemExit("Missing or invalid publisher configuration") from None

    key = publication_key(approval)
    try:
        with psycopg.connect(dsn, connect_timeout=10) as conn:
            conn.isolation_level = IsolationLevel.REPEATABLE_READ
            conn.execute("SET LOCAL statement_timeout = '60s'")
            identity = conn.execute(
                """
                SELECT current_user,
                       pg_has_role(current_user, 'bench_publication_publisher', 'USAGE')
                """
            ).fetchone()
            if identity != ("bench_catalog_publisher_job", True):
                raise SystemExit("The job requires the dedicated publisher login")
            result = conn.execute(
                "SELECT bench_publication.capture(%s, %s, %s::uuid[], %s::uuid[])",
                (key, approval.expected_generation, approval.alias_ids, approval.batch_ids),
            ).fetchone()
            if result is None:
                raise SystemExit("The approved publication returned no ID")
    except psycopg.Error as error:
        state = error.sqlstate or "unavailable"
        raise SystemExit(f"Publication failed (SQLSTATE {state})") from None

    print(json.dumps({"approval_key": key, "release_id": str(result[0])}, separators=(",", ":")))


if __name__ == "__main__":
    main()
