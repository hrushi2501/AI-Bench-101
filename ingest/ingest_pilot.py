from __future__ import annotations

import hashlib
import json
import os
import sys
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, LiteralString

import psycopg
from dotenv import dotenv_values
from pydantic import BaseModel, ConfigDict, TypeAdapter
from pymongo import ASCENDING, MongoClient
from pymongo.collection import Collection

_INGEST_DIR = Path(__file__).resolve().parent
if str(_INGEST_DIR) not in sys.path:
    sys.path.insert(0, str(_INGEST_DIR))

from coverage_engine import load_alias_lookup, normalize_model  # noqa: E402
from models import ConfidenceLevel, EvalResultRecord, ProvenanceTier  # noqa: E402

ROOT = _INGEST_DIR.parent
ENV_PATH = ROOT / ".env.local"
PILOT_RECORDS_PATH = ROOT / "pilot" / "public_pilot_records.json"
PILOT_SUMMARIES_PATH = ROOT / "pilot" / "task_fit_summaries.json"

COLLECTION_RAW_ARTIFACTS = "raw_artifacts"
BATCH_IDEMPOTENCY_KEY = "pilot-live-2026-11-v1"
BATCH_PIPELINE_NAME = "pilot_live_ingest"
BATCH_PIPELINE_VERSION = "1.0.0"
TASK_CATEGORY_SLUG = "function_tool_calling"

FRONTIER_COHORT: tuple[str, ...] = (
    "gemini-4-neon",
    "claude-fable-5.2",
    "gpt-6.2-astra",
    "claude-opus-5.5",
    "gemini-4-carbon",
    "gpt-6.2-sol",
    "claude-sonnet-5.5",
    "qwen4-max",
    "deepseek-v4.1-flash",
    "kimi-k3.1-pro",
    "grok-4.7",
    "glm-5.3-flash",
    "mistral-large-4",
)

LOCAL_16GB_COHORT: tuple[str, ...] = (
    "qwen3-14b",
    "qwen3-8b",
    "gemma-3-12b-it",
    "phi-4",
)

PILOT_PUBLISHED_MODEL_VERSIONS: tuple[str, ...] = FRONTIER_COHORT + LOCAL_16GB_COHORT


@dataclass(frozen=True)
class SourceSpec:
    source_slug: str
    benchmark_version_slug: str
    source_url: str
    source_version: str
    license_slug: str
    redistribution_allowed: bool
    attribution_text: str
    evaluated_at: date
    provenance_tier: ProvenanceTier


SOURCE_SPECS: dict[str, SourceSpec] = {
    "lmarena-agent-capability-2026-11": SourceSpec(
        source_slug="lmarena-agent-capability",
        benchmark_version_slug="lmarena-agent-capability-2026-11",
        source_url="https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset",
        source_version="2026-11-18",
        license_slug="CC-BY-4.0",
        redistribution_allowed=True,
        attribution_text="Arena / LMArena (lmarena-ai/leaderboard-dataset), CC BY 4.0",
        evaluated_at=date(2026, 11, 18),
        provenance_tier="third_party_leaderboard",
    ),
    "bfcl-v4-2026-04": SourceSpec(
        source_slug="bfcl-v4",
        benchmark_version_slug="bfcl-v4-2026-04",
        source_url="https://gorilla.cs.berkeley.edu/leaderboard.html",
        source_version="2026-04-12",
        license_slug="Apache-2.0",
        redistribution_allowed=True,
        attribution_text="UC Berkeley Gorilla / BFCL v4 (Apache-2.0)",
        evaluated_at=date(2026, 4, 12),
        provenance_tier="third_party_leaderboard",
    ),
    "livebench-2-0-2026-11-06": SourceSpec(
        source_slug="livebench-2-0",
        benchmark_version_slug="livebench-2-0-2026-11-06",
        source_url="https://livebench.ai/",
        source_version="2026-11-06",
        license_slug="CC-BY-SA-4.0",
        redistribution_allowed=False,
        attribution_text=(
            "LiveBench 2.0 (livebench.ai), CC BY-SA 4.0 — "
            "Internal / Fail-Closed pending explicit redistribution clearance"
        ),
        evaluated_at=date(2026, 11, 6),
        provenance_tier="standardized_harness",
    ),
}


@dataclass(frozen=True)
class EnvConfig:
    mongodb_uri: str | None
    mongodb_database: str
    introspection_url: str
    reader_url: str


class RawPilotRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    benchmark_version_slug: str
    raw_model_name: str
    metric_slug: str
    metric_value: float
    redistribution_allowed: bool
    license: str
    protocol_slug: str
    ci_lower: float | None = None
    ci_upper: float | None = None
    sample_size: int | None = None
    cost_per_successful_task_usd: float | None = None
    coding: float | None = None
    agentic: float | None = None
    reasoning: float | None = None
    cost_usd: float | None = None
    latency_mean_s: float | None = None


class RawTaskFitSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_version_slug: str
    confidence: ConfidenceLevel
    best_supported: str
    tradeoffs: str
    limits: str
    evidence: list[str]


@dataclass(frozen=True)
class ValidatedPilotRecord:
    raw_payload: dict[str, Any]
    eval_record: EvalResultRecord
    redistribution_allowed: bool


@dataclass(frozen=True)
class ArchivedSource:
    spec: SourceSpec
    raw_artifact_id: str | None
    sha256_checksum: str
    record_count: int


@dataclass(frozen=True)
class IngestStats:
    mongo_artifacts: int
    source_snapshots: int
    ingestion_batches: int
    batch_snapshots: int
    eval_runs: int
    benchmark_results: int
    task_fit_summaries: int
    task_fit_evidence: int
    published_models: int
    unpublished_bfcl_models: int


@dataclass(frozen=True)
class ReaderReport:
    public_models_catalog: int
    public_leaderboard_total: int
    public_leaderboard_by_source: dict[str, int]
    task_fit_summaries: int
    task_fit_evidence: int
    livebench_evidence_links: int


def _require_env(env: Mapping[str, str | None], key: str) -> str:
    value = env.get(key) or os.environ.get(key)
    if not value:
        raise RuntimeError(f"Missing required environment variable: {key}")
    return value


def load_env_config(env_path: Path = ENV_PATH) -> EnvConfig:
    env: dict[str, str | None] = dotenv_values(env_path) if env_path.exists() else {}
    mongodb_db = env.get("MONGODB_DATABASE") or os.environ.get("MONGODB_DATABASE") or "bench101"
    return EnvConfig(
        mongodb_uri=env.get("MONGODB_URI") or os.environ.get("MONGODB_URI"),
        mongodb_database=mongodb_db,
        introspection_url=_require_env(env, "DATABASE_INTROSPECTION_URL"),
        reader_url=_require_env(env, "DATABASE_URL"),
    )


def load_and_validate_pilot_records(
    records_path: Path = PILOT_RECORDS_PATH,
    alias_lookup: dict[str, str] | None = None,
) -> list[ValidatedPilotRecord]:
    lookup = alias_lookup if alias_lookup is not None else load_alias_lookup()
    raw_items = TypeAdapter(list[RawPilotRecord]).validate_json(
        records_path.read_text(encoding="utf-8")
    )

    validated: list[ValidatedPilotRecord] = []
    for item in raw_items:
        spec = SOURCE_SPECS.get(item.benchmark_version_slug)
        if spec is None:
            raise ValueError(
                f"Unknown benchmark_version_slug in pilot records: {item.benchmark_version_slug}"
            )
        if item.redistribution_allowed != spec.redistribution_allowed:
            raise ValueError(
                f"Redistribution mismatch for {item.benchmark_version_slug} / {item.raw_model_name}"
            )

        canonical_slug = normalize_model(item.raw_model_name, lookup)
        if canonical_slug is None:
            raise ValueError(f"Unmapped raw_model_name in pilot records: {item.raw_model_name!r}")

        eval_record = EvalResultRecord(
            benchmark_version_slug=item.benchmark_version_slug,
            protocol_slug=item.protocol_slug,
            raw_model_name=item.raw_model_name,
            canonical_model_version=canonical_slug,
            metric_slug=item.metric_slug,
            metric_value=item.metric_value,
            ci_lower=item.ci_lower,
            ci_upper=item.ci_upper,
            sample_size=item.sample_size,
            evaluated_at=spec.evaluated_at,
            provenance_tier=spec.provenance_tier,
            source_snapshot=spec.source_slug,
        )
        validated.append(
            ValidatedPilotRecord(
                raw_payload=item.model_dump(exclude_unset=True),
                eval_record=eval_record,
                redistribution_allowed=item.redistribution_allowed,
            )
        )
    return validated


def load_and_validate_summaries(
    summaries_path: Path = PILOT_SUMMARIES_PATH,
) -> list[RawTaskFitSummary]:
    summaries = TypeAdapter(list[RawTaskFitSummary]).validate_json(
        summaries_path.read_text(encoding="utf-8")
    )
    seen_slugs = {s.model_version_slug for s in summaries}
    expected_slugs = set(PILOT_PUBLISHED_MODEL_VERSIONS)
    if seen_slugs != expected_slugs:
        missing = sorted(expected_slugs - seen_slugs)
        extra = sorted(seen_slugs - expected_slugs)
        raise ValueError(f"Task-fit summary cohort mismatch: missing={missing}, extra={extra}")
    return summaries


def canonical_sha256(payload: list[dict[str, Any]]) -> str:
    serialized = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def archive_to_mongodb(
    mongodb_uri: str | None,
    mongodb_database: str,
    records: list[ValidatedPilotRecord],
) -> tuple[dict[str, ArchivedSource], int]:
    grouped: dict[str, list[dict[str, Any]]] = {bv: [] for bv in SOURCE_SPECS}
    for rec in records:
        bv = rec.eval_record.benchmark_version_slug
        grouped[bv].append(rec.raw_payload)

    if mongodb_uri is None:
        return {
            slug: ArchivedSource(spec, None, canonical_sha256(grouped[slug]), len(grouped[slug]))
            for slug, spec in SOURCE_SPECS.items()
        }, 0

    client: MongoClient[dict[str, Any]] = MongoClient(
        mongodb_uri,
        serverSelectionTimeoutMS=10000,
    )
    try:
        collection: Collection[dict[str, Any]] = client[mongodb_database][
            COLLECTION_RAW_ARTIFACTS
        ]
        collection.create_index(
            [("source_slug", ASCENDING), ("sha256_checksum", ASCENDING)],
            unique=True,
        )

        archived: dict[str, ArchivedSource] = {}
        now_utc = datetime.now(UTC)
        for bv_slug, spec in SOURCE_SPECS.items():
            group_payload = grouped[bv_slug]
            digest = canonical_sha256(group_payload)
            collection.update_one(
                {"source_slug": spec.source_slug, "sha256_checksum": digest},
                {
                    "$set": {
                        "benchmark_version_slug": spec.benchmark_version_slug,
                        "source_url": spec.source_url,
                        "source_version": spec.source_version,
                        "license_slug": spec.license_slug,
                        "redistribution_allowed": spec.redistribution_allowed,
                        "attribution_text": spec.attribution_text,
                        "record_count": len(group_payload),
                        "payload": group_payload,
                    },
                    "$setOnInsert": {
                        "source_slug": spec.source_slug,
                        "sha256_checksum": digest,
                        "fetched_at": now_utc,
                    },
                },
                upsert=True,
            )
            doc = collection.find_one(
                {"source_slug": spec.source_slug, "sha256_checksum": digest},
                {"_id": 1},
            )
            if doc is None or "_id" not in doc:
                raise RuntimeError(
                    f"Failed to retrieve raw_artifact_id for source {spec.source_slug}"
                )
            archived[bv_slug] = ArchivedSource(
                spec=spec,
                raw_artifact_id=str(doc["_id"]),
                sha256_checksum=digest,
                record_count=len(group_payload),
            )

        total_docs = collection.count_documents({})
        return archived, total_docs
    finally:
        client.close()


def _to_decimal(value: float | None) -> Decimal | None:
    if value is None:
        return None
    return Decimal(str(value))


def _fetch_uuid_map(
    cur: psycopg.Cursor[tuple[Any, ...]],
    query: LiteralString,
) -> dict[str, uuid.UUID]:
    cur.execute(query)
    mapping: dict[str, uuid.UUID] = {}
    for slug, row_id in cur.fetchall():
        if not isinstance(slug, str) or not isinstance(row_id, uuid.UUID):
            raise RuntimeError(f"Unexpected lookup row type: {type(slug)}, {type(row_id)}")
        mapping[slug] = row_id
    return mapping


def _upsert_source_snapshots(
    cur: psycopg.Cursor[tuple[Any, ...]],
    archives: dict[str, ArchivedSource],
) -> dict[str, uuid.UUID]:
    snapshot_ids: dict[str, uuid.UUID] = {}
    for bv_slug, archive in archives.items():
        spec = archive.spec
        cur.execute(
            """
            INSERT INTO source_snapshots (
                source_slug, source_url, source_version, license_slug,
                redistribution_allowed, attribution_text, sha256_checksum, raw_artifact_id
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (source_slug, sha256_checksum) DO UPDATE SET
                source_url = EXCLUDED.source_url,
                source_version = EXCLUDED.source_version,
                license_slug = EXCLUDED.license_slug,
                redistribution_allowed = EXCLUDED.redistribution_allowed,
                attribution_text = EXCLUDED.attribution_text,
                raw_artifact_id = COALESCE(
                    EXCLUDED.raw_artifact_id,
                    source_snapshots.raw_artifact_id
                )
            RETURNING id;
            """,
            (
                spec.source_slug,
                spec.source_url,
                spec.source_version,
                spec.license_slug,
                spec.redistribution_allowed,
                spec.attribution_text,
                archive.sha256_checksum,
                archive.raw_artifact_id,
            ),
        )
        row = cur.fetchone()
        if row is None or not isinstance(row[0], uuid.UUID):
            raise RuntimeError(f"Failed to upsert source_snapshot for {spec.source_slug}")
        snapshot_ids[bv_slug] = row[0]
    return snapshot_ids


def _upsert_ingestion_batch(
    cur: psycopg.Cursor[tuple[Any, ...]],
    record_count: int,
    snapshot_ids: dict[str, uuid.UUID],
) -> uuid.UUID:
    cur.execute(
        """
        INSERT INTO ingestion_batches (
            idempotency_key, pipeline_name, pipeline_version, status,
            records_upserted, records_quarantined, published_at, notes
        )
        VALUES (%s, %s, %s, 'published', %s, 0, NOW(), %s)
        ON CONFLICT (idempotency_key) DO UPDATE SET
            pipeline_name = EXCLUDED.pipeline_name,
            pipeline_version = EXCLUDED.pipeline_version,
            status = 'published',
            records_upserted = EXCLUDED.records_upserted,
            records_quarantined = EXCLUDED.records_quarantined,
            published_at = COALESCE(ingestion_batches.published_at, NOW()),
            notes = EXCLUDED.notes
        RETURNING id;
        """,
        (
            BATCH_IDEMPOTENCY_KEY,
            BATCH_PIPELINE_NAME,
            BATCH_PIPELINE_VERSION,
            record_count,
            "Pilot live ingestion: LMArena (13), BFCL v4 (9)",
        ),
    )
    row = cur.fetchone()
    if row is None or not isinstance(row[0], uuid.UUID):
        raise RuntimeError("Failed to upsert ingestion_batches row")
    batch_id = row[0]

    for snap_id in snapshot_ids.values():
        cur.execute(
            """
            INSERT INTO ingestion_batch_snapshots (batch_id, snapshot_id)
            VALUES (%s, %s)
            ON CONFLICT (batch_id, snapshot_id) DO NOTHING;
            """,
            (batch_id, snap_id),
        )
    return batch_id


def _upsert_eval_runs_and_results(
    cur: psycopg.Cursor[tuple[Any, ...]],
    records: list[ValidatedPilotRecord],
    archives: dict[str, ArchivedSource],
    snapshot_ids: dict[str, uuid.UUID],
    batch_id: uuid.UUID,
    protocol_ids: dict[str, uuid.UUID],
    model_version_ids: dict[str, uuid.UUID],
    metric_ids: dict[str, uuid.UUID],
) -> dict[tuple[str, str], uuid.UUID]:
    primary_result_ids: dict[tuple[str, str], uuid.UUID] = {}

    for rec in records:
        ev = rec.eval_record
        if ev.canonical_model_version is None:
            raise ValueError(f"Missing canonical_model_version for {ev.raw_model_name}")

        protocol_id = protocol_ids.get(ev.protocol_slug)
        if protocol_id is None:
            raise KeyError(f"Seeded evaluation_protocol not found: {ev.protocol_slug}")

        model_version_id = model_version_ids.get(ev.canonical_model_version)
        if model_version_id is None:
            raise KeyError(f"Seeded model_version not found: {ev.canonical_model_version}")

        metric_id = metric_ids.get(ev.metric_slug)
        if metric_id is None:
            raise KeyError(f"Seeded metric not found: {ev.metric_slug}")

        snapshot_id = snapshot_ids[ev.benchmark_version_slug]
        raw_artifact_id = archives[ev.benchmark_version_slug].raw_artifact_id

        cur.execute(
            """
            SELECT id
            FROM eval_runs
            WHERE protocol_id = %s
              AND model_version_id = %s
              AND snapshot_id = %s
              AND eval_condition = 'standard'
            ORDER BY created_at ASC
            LIMIT 1;
            """,
            (protocol_id, model_version_id, snapshot_id),
        )
        existing_run = cur.fetchone()
        if existing_run is not None:
            eval_run_id = existing_run[0]
            if not isinstance(eval_run_id, uuid.UUID):
                raise RuntimeError("Unexpected eval_run_id type")
            cur.execute(
                """
                UPDATE eval_runs
                SET batch_id = %s,
                    evaluated_at = %s,
                    raw_artifact_id = %s
                WHERE id = %s;
                """,
                (batch_id, ev.evaluated_at, raw_artifact_id, eval_run_id),
            )
        else:
            cur.execute(
                """
                INSERT INTO eval_runs (
                    protocol_id, model_version_id, snapshot_id, batch_id,
                    eval_condition, evaluated_at, raw_artifact_id
                )
                VALUES (%s, %s, %s, %s, 'standard', %s, %s)
                RETURNING id;
                """,
                (
                    protocol_id,
                    model_version_id,
                    snapshot_id,
                    batch_id,
                    ev.evaluated_at,
                    raw_artifact_id,
                ),
            )
            inserted_run = cur.fetchone()
            if inserted_run is None or not isinstance(inserted_run[0], uuid.UUID):
                raise RuntimeError("Failed to insert eval_runs row")
            eval_run_id = inserted_run[0]

        cur.execute(
            """
            INSERT INTO benchmark_results (
                eval_run_id, metric_id, metric_value, ci_lower, ci_upper,
                sample_size, is_primary, is_missing
            )
            VALUES (%s, %s, %s, %s, %s, %s, TRUE, FALSE)
            ON CONFLICT (eval_run_id, metric_id) DO UPDATE SET
                metric_value = EXCLUDED.metric_value,
                ci_lower = EXCLUDED.ci_lower,
                ci_upper = EXCLUDED.ci_upper,
                sample_size = EXCLUDED.sample_size,
                is_primary = EXCLUDED.is_primary,
                is_missing = EXCLUDED.is_missing
            RETURNING id;
            """,
            (
                eval_run_id,
                metric_id,
                _to_decimal(ev.metric_value),
                _to_decimal(ev.ci_lower),
                _to_decimal(ev.ci_upper),
                ev.sample_size,
            ),
        )
        res_row = cur.fetchone()
        if res_row is None or not isinstance(res_row[0], uuid.UUID):
            raise RuntimeError("Failed to upsert benchmark_results row")
        primary_result_ids[(ev.canonical_model_version, ev.benchmark_version_slug)] = res_row[0]

    return primary_result_ids


def _resolve_redistributable_evidence_result_id(
    model_version_slug: str,
    primary_result_ids: dict[tuple[str, str], uuid.UUID],
) -> uuid.UUID:
    preferred_sources = (
        "lmarena-agent-capability-2026-11",
        "bfcl-v4-2026-04",
    )
    for bv_slug in preferred_sources:
        spec = SOURCE_SPECS[bv_slug]
        if not spec.redistribution_allowed:
            continue
        result_id = primary_result_ids.get((model_version_slug, bv_slug))
        if result_id is not None:
            return result_id
    raise RuntimeError(
        f"No redistributable primary benchmark_result found for {model_version_slug}"
    )


def _upsert_summaries_and_evidence(
    cur: psycopg.Cursor[tuple[Any, ...]],
    summaries: list[RawTaskFitSummary],
    batch_id: uuid.UUID,
    task_category_id: uuid.UUID,
    model_version_ids: dict[str, uuid.UUID],
    primary_result_ids: dict[tuple[str, str], uuid.UUID],
) -> None:
    for summary in summaries:
        model_version_id = model_version_ids.get(summary.model_version_slug)
        if model_version_id is None:
            raise KeyError(f"Seeded model_version not found: {summary.model_version_slug}")

        # Explicit IS NULL lookup because UNIQUE (model_version_id, task_category_id, harness_id)
        # uses PostgreSQL default NULLS DISTINCT when harness_id IS NULL.
        cur.execute(
            """
            SELECT id
            FROM task_fit_summaries
            WHERE model_version_id = %s
              AND task_category_id = %s
              AND harness_id IS NULL
            ORDER BY generated_at ASC
            LIMIT 1;
            """,
            (model_version_id, task_category_id),
        )
        existing_summary = cur.fetchone()
        if existing_summary is not None:
            summary_id = existing_summary[0]
            if not isinstance(summary_id, uuid.UUID):
                raise RuntimeError("Unexpected summary_id type")
            cur.execute(
                """
                UPDATE task_fit_summaries
                SET batch_id = %s,
                    best_supported_summary = %s,
                    tradeoffs_summary = %s,
                    limits_summary = %s,
                    confidence_level = %s,
                    reviewed_by_human = TRUE
                WHERE id = %s;
                """,
                (
                    batch_id,
                    summary.best_supported,
                    summary.tradeoffs,
                    summary.limits,
                    summary.confidence,
                    summary_id,
                ),
            )
        else:
            cur.execute(
                """
                INSERT INTO task_fit_summaries (
                    model_version_id, task_category_id, harness_id, batch_id,
                    best_supported_summary, tradeoffs_summary, limits_summary,
                    confidence_level, reviewed_by_human
                )
                VALUES (%s, %s, NULL, %s, %s, %s, %s, %s, TRUE)
                RETURNING id;
                """,
                (
                    model_version_id,
                    task_category_id,
                    batch_id,
                    summary.best_supported,
                    summary.tradeoffs,
                    summary.limits,
                    summary.confidence,
                ),
            )
            inserted_summary = cur.fetchone()
            if inserted_summary is None or not isinstance(inserted_summary[0], uuid.UUID):
                raise RuntimeError("Failed to insert task_fit_summaries row")
            summary_id = inserted_summary[0]

        evidence_result_id = _resolve_redistributable_evidence_result_id(
            summary.model_version_slug,
            primary_result_ids,
        )
        cur.execute(
            """
            INSERT INTO task_fit_evidence (summary_id, result_id, evidence_role)
            VALUES (%s, %s, 'strength')
            ON CONFLICT (summary_id, result_id, evidence_role) DO NOTHING;
            """,
            (summary_id, evidence_result_id),
        )


def _count_table(cur: psycopg.Cursor[tuple[Any, ...]], query: LiteralString) -> int:
    cur.execute(query)
    row = cur.fetchone()
    if row is None or not isinstance(row[0], int):
        raise RuntimeError("Expected integer count result")
    return row[0]


def ingest_to_postgres(
    introspection_url: str,
    archives: dict[str, ArchivedSource],
    records: list[ValidatedPilotRecord],
    summaries: list[RawTaskFitSummary],
    mongo_artifacts: int,
) -> IngestStats:
    with (
        psycopg.connect(introspection_url) as conn,
        conn.transaction(),
        conn.cursor() as cur,
    ):
        snapshot_ids = _upsert_source_snapshots(cur, archives)
        batch_id = _upsert_ingestion_batch(cur, len(records), snapshot_ids)

        protocol_ids = _fetch_uuid_map(cur, "SELECT slug, id FROM evaluation_protocols;")
        model_version_ids = _fetch_uuid_map(cur, "SELECT slug, id FROM model_versions;")
        metric_ids = _fetch_uuid_map(cur, "SELECT slug, id FROM metrics;")

        cur.execute(
            "SELECT id FROM task_categories WHERE slug = %s;",
            (TASK_CATEGORY_SLUG,),
        )
        tc_row = cur.fetchone()
        if tc_row is None or not isinstance(tc_row[0], uuid.UUID):
            raise RuntimeError(f"Seeded task_category not found: {TASK_CATEGORY_SLUG}")
        task_category_id = tc_row[0]

        primary_result_ids = _upsert_eval_runs_and_results(
            cur=cur,
            records=records,
            archives=archives,
            snapshot_ids=snapshot_ids,
            batch_id=batch_id,
            protocol_ids=protocol_ids,
            model_version_ids=model_version_ids,
            metric_ids=metric_ids,
        )

        _upsert_summaries_and_evidence(
            cur=cur,
            summaries=summaries,
            batch_id=batch_id,
            task_category_id=task_category_id,
            model_version_ids=model_version_ids,
            primary_result_ids=primary_result_ids,
        )

        cur.execute(
            """
            UPDATE models AS m
            SET is_published = TRUE
            FROM model_versions AS mv
            WHERE mv.model_id = m.id
              AND mv.slug = ANY(%s)
              AND m.is_published = FALSE;
            """,
            (list(PILOT_PUBLISHED_MODEL_VERSIONS),),
        )

        extra_bfcl_slugs = [
            "claude-opus-4.5",
            "claude-sonnet-4.5",
            "gemini-3-pro",
            "llama-4-maverick",
            "llama-4-scout",
        ]
        cur.execute(
            """
            SELECT count(*)
            FROM models AS m
            JOIN model_versions AS mv ON mv.model_id = m.id
            WHERE mv.slug = ANY(%s)
              AND m.is_published = FALSE;
            """,
            (extra_bfcl_slugs,),
        )
        unpub_row = cur.fetchone()
        unpublished_bfcl = unpub_row[0] if unpub_row and isinstance(unpub_row[0], int) else 0

        non_redist_links = _count_table(
            cur,
            """
            SELECT count(*)
            FROM task_fit_evidence AS tfe
            JOIN benchmark_results AS br ON br.id = tfe.result_id
            JOIN eval_runs AS er ON er.id = br.eval_run_id
            JOIN source_snapshots AS ss ON ss.id = er.snapshot_id
            WHERE ss.redistribution_allowed = FALSE;
            """,
        )
        if non_redist_links != 0:
            raise RuntimeError(
                f"Non-redistributable evidence links detected: {non_redist_links}"
            )

        return IngestStats(
            mongo_artifacts=mongo_artifacts,
            source_snapshots=_count_table(cur, "SELECT count(*) FROM source_snapshots;"),
            ingestion_batches=_count_table(cur, "SELECT count(*) FROM ingestion_batches;"),
            batch_snapshots=_count_table(
                cur, "SELECT count(*) FROM ingestion_batch_snapshots;"
            ),
            eval_runs=_count_table(cur, "SELECT count(*) FROM eval_runs;"),
            benchmark_results=_count_table(cur, "SELECT count(*) FROM benchmark_results;"),
            task_fit_summaries=_count_table(cur, "SELECT count(*) FROM task_fit_summaries;"),
            task_fit_evidence=_count_table(cur, "SELECT count(*) FROM task_fit_evidence;"),
            published_models=_count_table(
                cur, "SELECT count(*) FROM models WHERE is_published = TRUE;"
            ),
            unpublished_bfcl_models=unpublished_bfcl,
        )


def verify_reader_views(reader_url: str) -> ReaderReport:
    # Disable server-side prepared statements for Supabase transaction pooler (port 6543).
    with psycopg.connect(reader_url, prepare_threshold=None) as conn, conn.cursor() as cur:
        models_count = _count_table(cur, "SELECT count(*) FROM public_models_catalog;")

        cur.execute(
            """
            SELECT source_slug, count(*)
            FROM public_leaderboard_results
            GROUP BY source_slug
            ORDER BY source_slug;
            """
        )
        by_source: dict[str, int] = {}
        for source_slug, count_val in cur.fetchall():
            if not isinstance(source_slug, str) or not isinstance(count_val, int):
                raise RuntimeError("Unexpected row in public_leaderboard_results aggregate")
            by_source[source_slug] = count_val

        summaries_count = _count_table(cur, "SELECT count(*) FROM task_fit_summaries;")
        evidence_count = _count_table(cur, "SELECT count(*) FROM task_fit_evidence;")

        livebench_links = _count_table(
            cur,
            """
            SELECT count(*)
            FROM task_fit_evidence AS tfe
            JOIN benchmark_results AS br ON br.id = tfe.result_id
            JOIN eval_runs AS er ON er.id = br.eval_run_id
            JOIN source_snapshots AS ss ON ss.id = er.snapshot_id
            WHERE ss.source_slug = 'livebench-2-0';
            """,
        )

    total_leaderboard = sum(by_source.values())
    report = ReaderReport(
        public_models_catalog=models_count,
        public_leaderboard_total=total_leaderboard,
        public_leaderboard_by_source=by_source,
        task_fit_summaries=summaries_count,
        task_fit_evidence=evidence_count,
        livebench_evidence_links=livebench_links,
    )

    if report.public_models_catalog != 17:
        raise RuntimeError(
            f"Expected 17 rows in public_models_catalog, got {report.public_models_catalog}"
        )
    if report.public_leaderboard_by_source != {
        "bfcl-v4": 4,
        "lmarena-agent-capability": 13,
    }:
        raise RuntimeError(
            "Unexpected public_leaderboard_results breakdown: "
            f"{report.public_leaderboard_by_source}"
        )
    if report.task_fit_summaries != 17:
        raise RuntimeError(
            f"Expected 17 rows in task_fit_summaries, got {report.task_fit_summaries}"
        )
    if report.task_fit_evidence != 17:
        raise RuntimeError(
            f"Expected 17 rows in task_fit_evidence, got {report.task_fit_evidence}"
        )
    if report.livebench_evidence_links != 0:
        raise RuntimeError(
            f"Non-zero LiveBench evidence links detected: {report.livebench_evidence_links}"
        )

    return report


def run_pipeline() -> tuple[IngestStats, ReaderReport]:
    config = load_env_config()
    records = load_and_validate_pilot_records()
    summaries = load_and_validate_summaries()

    archives, mongo_count = archive_to_mongodb(
        mongodb_uri=config.mongodb_uri,
        mongodb_database=config.mongodb_database,
        records=records,
    )
    stats = ingest_to_postgres(
        introspection_url=config.introspection_url,
        archives=archives,
        records=records,
        summaries=summaries,
        mongo_artifacts=mongo_count,
    )
    reader_report = verify_reader_views(config.reader_url)
    return stats, reader_report


def main() -> None:
    stats, reader = run_pipeline()
    print("=== Bench 101 Pilot Ingestion Complete ===")
    print(f"MongoDB raw_artifacts:        {stats.mongo_artifacts}")
    print(f"Postgres source_snapshots:    {stats.source_snapshots}")
    print(f"Postgres ingestion_batches:   {stats.ingestion_batches}")
    print(f"Postgres batch_snapshots:     {stats.batch_snapshots}")
    print(f"Postgres eval_runs:           {stats.eval_runs}")
    print(f"Postgres benchmark_results:   {stats.benchmark_results}")
    print(f"Postgres task_fit_summaries:  {stats.task_fit_summaries}")
    print(f"Postgres task_fit_evidence:   {stats.task_fit_evidence}")
    print(f"Postgres published models:    {stats.published_models}")
    print(f"Postgres unpublished BFCL:    {stats.unpublished_bfcl_models}")
    print("=== Reader Verification (bench_catalog_reader) ===")
    print(f"public_models_catalog:        {reader.public_models_catalog}")
    print(f"public_leaderboard_results:   {reader.public_leaderboard_total}")
    for source_slug, cnt in sorted(reader.public_leaderboard_by_source.items()):
        print(f"  - {source_slug}: {cnt}")
    print("  - livebench-2-0: 0 (hidden by RLS)")
    print(f"task_fit_summaries (reader):  {reader.task_fit_summaries}")
    print(f"task_fit_evidence (reader):   {reader.task_fit_evidence}")
    print(f"livebench evidence links:     {reader.livebench_evidence_links}")


if __name__ == "__main__":
    if sys.argv[1:] == ["--validate-only"]:
        try:
            records = load_and_validate_pilot_records()
            summaries = load_and_validate_summaries()
        except ValueError as exc:
            raise SystemExit(f"Pilot validation failed: {exc}") from exc
        print(f"Validated {len(records)} results and {len(summaries)} task summaries.")
        print(f"Restricted results: {sum(not record.redistribution_allowed for record in records)}")
    elif sys.argv[1:]:
        raise SystemExit("Usage: python ingest/ingest_pilot.py [--validate-only]")
    else:
        main()
