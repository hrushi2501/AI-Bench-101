"""Import a strict-v1 ResearchSubmission JSON handoff into Bench 101 Postgres."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg
from dotenv import dotenv_values
from psycopg import IsolationLevel
from pydantic import ValidationError

_INGEST_DIR = Path(__file__).resolve().parent
if str(_INGEST_DIR) not in sys.path:
    sys.path.insert(0, str(_INGEST_DIR))

from ingest_pilot import ENV_PATH, _count_table, _to_decimal  # noqa: E402
from research_submission import Observation, ResearchSubmission  # noqa: E402

PIPELINE_NAME = "research_submission_v1_ingest"
PIPELINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class ValidatedV1Handoff:
    submission: ResearchSubmission
    source_slug: str
    sha256_checksum: str
    redistribution_allowed: bool
    license_slug: str
    attribution_text: str
    raw_bytes_len: int


@dataclass(frozen=True)
class V1IngestResult:
    source_slug: str
    sha256_checksum: str
    snapshot_id: uuid.UUID
    batch_id: uuid.UUID
    redistribution_allowed: bool
    observations_processed: int
    eval_runs_total: int
    benchmark_results_total: int
    result_ids: tuple[uuid.UUID, ...]
    publication_release_id: uuid.UUID | None = None


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    if not cleaned:
        raise ValueError(f"Cannot derive slug from empty value: {value!r}")
    return cleaned


def effective_protocol_slug(obs: Observation) -> str:
    slice_name = obs.conditions.get("slice")
    if slice_name and slice_name != "all":
        return f"{obs.protocol}:{slice_name}"
    return obs.protocol


def load_and_validate_v1_submission(
    submission_path: Path,
    *,
    source_slug: str | None = None,
) -> ValidatedV1Handoff:
    raw_bytes = submission_path.read_bytes()
    sha256_checksum = hashlib.sha256(raw_bytes).hexdigest()
    submission = ResearchSubmission.model_validate_json(raw_bytes)

    unresolved = [
        obs.raw_model_name for obs in submission.observations if obs.model_version is None
    ]
    if unresolved:
        raise ValueError(
            f"Unresolved canonical model_version for {len(unresolved)} observations: "
            f"{unresolved[:5]}"
        )

    seen_releases: set[str] = set()
    for model in submission.models:
        if model.release in seen_releases:
            raise ValueError(f"Duplicate model release in submission.models: {model.release!r}")
        seen_releases.add(model.release)

    seen_obs_keys: set[tuple[str, str, str, str, str]] = set()
    for obs in submission.observations:
        assert obs.model_version is not None
        key = (
            obs.model_version,
            obs.benchmark_version,
            effective_protocol_slug(obs),
            obs.metric,
            obs.evaluated_on.isoformat(),
        )
        if key in seen_obs_keys:
            raise ValueError(f"Duplicate observation key in submission: {key}")
        seen_obs_keys.add(key)

    derived_source_slug = source_slug or _slugify(submission.artifact.publisher)
    redistribution_allowed = submission.artifact.permission == "approved"
    license_slug = submission.artifact.license or "Proprietary"
    attribution_text = (
        submission.artifact.attribution
        or f"{submission.artifact.publisher} ({submission.artifact.permission})"
    )

    return ValidatedV1Handoff(
        submission=submission,
        source_slug=derived_source_slug,
        sha256_checksum=sha256_checksum,
        redistribution_allowed=redistribution_allowed,
        license_slug=license_slug,
        attribution_text=attribution_text,
        raw_bytes_len=len(raw_bytes),
    )


def _resolve_model_version_id(
    obs: Observation,
    version_slug_map: dict[str, uuid.UUID],
    alias_map: dict[str, set[uuid.UUID]],
) -> uuid.UUID:
    if obs.model_version is None:
        raise ValueError(f"Unresolved model_version for raw_model_name={obs.raw_model_name!r}")

    candidates: set[uuid.UUID] = set()
    if obs.model_version in version_slug_map:
        candidates.add(version_slug_map[obs.model_version])
    if obs.model_version in alias_map:
        candidates.update(alias_map[obs.model_version])

    if not candidates:
        raise ValueError(f"Unresolved canonical model_version in DB: {obs.model_version!r}")
    if len(candidates) > 1:
        raise ValueError(f"Ambiguous canonical model_version in DB: {obs.model_version!r}")

    resolved_id = next(iter(candidates))
    raw_matches = alias_map.get(obs.raw_model_name)
    if raw_matches and resolved_id not in raw_matches:
        raise ValueError(
            f"Conflicting alias mapping for raw_model_name={obs.raw_model_name!r} "
            f"vs model_version={obs.model_version!r}"
        )
    return resolved_id


def _resolve_introspection_dsn(explicit_dsn: str | None) -> str:
    if explicit_dsn:
        return explicit_dsn
    env: dict[str, str | None] = dotenv_values(ENV_PATH) if ENV_PATH.exists() else {}
    dsn = (
        os.environ.get("BENCH_TEST_INGEST_DSN")
        or env.get("DATABASE_INTROSPECTION_URL")
        or os.environ.get("DATABASE_INTROSPECTION_URL")
    )
    if not dsn:
        raise RuntimeError("Missing database DSN (--dsn or DATABASE_INTROSPECTION_URL)")
    return dsn


def ingest_v1_to_postgres(
    dsn: str,
    handoff: ValidatedV1Handoff,
    *,
    idempotency_key: str | None = None,
    publish_models: bool = False,
    capture_publication: bool = False,
    publication_key: str | None = None,
    conn: psycopg.Connection[tuple[Any, ...]] | None = None,
) -> V1IngestResult:
    batch_key = idempotency_key or f"v1:{handoff.source_slug}:{handoff.sha256_checksum[:16]}"
    pub_key = publication_key or f"v1-stage:{handoff.source_slug}:{handoff.sha256_checksum[:16]}"

    own_conn = conn is None
    active_conn = psycopg.connect(dsn) if conn is None else conn
    try:
        with active_conn.transaction(), active_conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO source_snapshots (
                    source_slug, source_url, source_version, license_slug,
                    redistribution_allowed, attribution_text, sha256_checksum
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (source_slug, sha256_checksum) DO UPDATE SET
                    source_url = EXCLUDED.source_url,
                    source_version = EXCLUDED.source_version,
                    license_slug = EXCLUDED.license_slug,
                    redistribution_allowed = EXCLUDED.redistribution_allowed,
                    attribution_text = EXCLUDED.attribution_text
                RETURNING id;
                """,
                (
                    handoff.source_slug,
                    str(handoff.submission.artifact.url),
                    handoff.submission.artifact.release,
                    handoff.license_slug,
                    handoff.redistribution_allowed,
                    handoff.attribution_text,
                    handoff.sha256_checksum,
                ),
            )
            snap_row = cur.fetchone()
            if snap_row is None or not isinstance(snap_row[0], uuid.UUID):
                raise RuntimeError("Failed to upsert source_snapshots row")
            snapshot_id = snap_row[0]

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
                    batch_key,
                    PIPELINE_NAME,
                    PIPELINE_VERSION,
                    len(handoff.submission.observations),
                    f"ResearchSubmission v1 ({handoff.source_slug}, "
                    f"{handoff.submission.artifact.release})",
                ),
            )
            batch_row = cur.fetchone()
            if batch_row is None or not isinstance(batch_row[0], uuid.UUID):
                raise RuntimeError("Failed to upsert ingestion_batches row")
            batch_id = batch_row[0]

            cur.execute(
                """
                INSERT INTO ingestion_batch_snapshots (batch_id, snapshot_id)
                VALUES (%s, %s)
                ON CONFLICT (batch_id, snapshot_id) DO NOTHING;
                """,
                (batch_id, snapshot_id),
            )

            cur.execute("SELECT slug, id FROM model_versions;")
            version_slug_map: dict[str, uuid.UUID] = {
                slug: row_id for slug, row_id in cur.fetchall()
            }

            cur.execute("SELECT raw_identifier, model_version_id FROM model_aliases;")
            alias_map: dict[str, set[uuid.UUID]] = {}
            for raw_id, mv_id in cur.fetchall():
                alias_map.setdefault(raw_id, set()).add(mv_id)

            cur.execute("SELECT slug, id FROM benchmark_versions;")
            bv_map: dict[str, uuid.UUID] = {slug: row_id for slug, row_id in cur.fetchall()}

            cur.execute("SELECT slug, id, benchmark_version_id FROM evaluation_protocols;")
            protocol_map: dict[str, tuple[uuid.UUID, uuid.UUID]] = {
                slug: (row_id, bv_id) for slug, row_id, bv_id in cur.fetchall()
            }

            cur.execute("SELECT slug, id, unit FROM metrics;")
            metric_map: dict[str, tuple[uuid.UUID, str]] = {
                slug: (row_id, unit) for slug, row_id, unit in cur.fetchall()
            }

            resolved_rows: list[
                tuple[Observation, uuid.UUID, uuid.UUID, uuid.UUID]
            ] = []
            imported_mv_ids: set[uuid.UUID] = set()
            for obs in handoff.submission.observations:
                mv_id = _resolve_model_version_id(obs, version_slug_map, alias_map)
                bv_id = bv_map.get(obs.benchmark_version)
                if bv_id is None:
                    raise ValueError(
                        f"Unresolved benchmark_version in DB: {obs.benchmark_version!r}"
                    )

                eff_proto = effective_protocol_slug(obs)
                proto_entry = protocol_map.get(eff_proto)
                if proto_entry is None:
                    raise ValueError(f"Unresolved evaluation_protocol in DB: {eff_proto!r}")
                proto_id, proto_bv_id = proto_entry
                if proto_bv_id != bv_id:
                    raise ValueError(
                        f"Protocol {eff_proto!r} belongs to a different benchmark_version "
                        f"than {obs.benchmark_version!r}"
                    )

                metric_entry = metric_map.get(obs.metric)
                if metric_entry is None:
                    raise ValueError(f"Unresolved metric in DB: {obs.metric!r}")
                metric_id, metric_unit = metric_entry
                if metric_unit != obs.unit:
                    raise ValueError(
                        f"Metric unit mismatch for {obs.metric!r}: "
                        f"DB={metric_unit!r}, submission={obs.unit!r}"
                    )

                resolved_rows.append((obs, mv_id, proto_id, metric_id))
                imported_mv_ids.add(mv_id)

            result_ids: list[uuid.UUID] = []
            for obs, mv_id, proto_id, metric_id in resolved_rows:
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
                    (proto_id, mv_id, snapshot_id),
                )
                existing_run = cur.fetchone()
                if existing_run is not None:
                    eval_run_id = existing_run[0]
                    cur.execute(
                        """
                        UPDATE eval_runs
                        SET batch_id = %s,
                            evaluated_at = %s
                        WHERE id = %s;
                        """,
                        (batch_id, obs.evaluated_on, eval_run_id),
                    )
                else:
                    cur.execute(
                        """
                        INSERT INTO eval_runs (
                            protocol_id, model_version_id, snapshot_id, batch_id,
                            eval_condition, evaluated_at
                        )
                        VALUES (%s, %s, %s, %s, 'standard', %s)
                        RETURNING id;
                        """,
                        (proto_id, mv_id, snapshot_id, batch_id, obs.evaluated_on),
                    )
                    inserted = cur.fetchone()
                    if inserted is None or not isinstance(inserted[0], uuid.UUID):
                        raise RuntimeError("Failed to insert eval_runs row")
                    eval_run_id = inserted[0]

                is_missing = obs.value is None
                cur.execute(
                    """
                    INSERT INTO benchmark_results (
                        eval_run_id, metric_id, metric_value, is_primary, is_missing
                    )
                    VALUES (%s, %s, %s, TRUE, %s)
                    ON CONFLICT (eval_run_id, metric_id) DO UPDATE SET
                        metric_value = EXCLUDED.metric_value,
                        is_primary = EXCLUDED.is_primary,
                        is_missing = EXCLUDED.is_missing
                    RETURNING id;
                    """,
                    (eval_run_id, metric_id, _to_decimal(obs.value), is_missing),
                )
                res_row = cur.fetchone()
                if res_row is None or not isinstance(res_row[0], uuid.UUID):
                    raise RuntimeError("Failed to upsert benchmark_results row")
                result_ids.append(res_row[0])

            if publish_models and handoff.redistribution_allowed and imported_mv_ids:
                cur.execute(
                    """
                    UPDATE models AS m
                    SET is_published = TRUE
                    FROM model_versions AS mv
                    WHERE mv.model_id = m.id
                      AND mv.id = ANY(%s)
                      AND m.is_published = FALSE;
                    """,
                    (list(imported_mv_ids),),
                )

            eval_runs_total = _count_table(cur, "SELECT count(*) FROM eval_runs;")
            benchmark_results_total = _count_table(cur, "SELECT count(*) FROM benchmark_results;")

        release_id: uuid.UUID | None = None
        if capture_publication:
            release_id = capture_staged_publication(
                dsn=dsn,
                request_key=pub_key,
                batch_ids=batch_id,
                conn=active_conn if not own_conn else None,
            )

        return V1IngestResult(
            source_slug=handoff.source_slug,
            sha256_checksum=handoff.sha256_checksum,
            snapshot_id=snapshot_id,
            batch_id=batch_id,
            redistribution_allowed=handoff.redistribution_allowed,
            observations_processed=len(resolved_rows),
            eval_runs_total=eval_runs_total,
            benchmark_results_total=benchmark_results_total,
            result_ids=tuple(result_ids),
            publication_release_id=release_id,
        )
    finally:
        if own_conn:
            active_conn.close()


def capture_staged_publication(
    dsn: str,
    request_key: str,
    batch_ids: uuid.UUID | list[uuid.UUID],
    *,
    conn: psycopg.Connection[tuple[Any, ...]] | None = None,
) -> uuid.UUID:
    selected_batches = [batch_ids] if isinstance(batch_ids, uuid.UUID) else list(batch_ids)
    own_conn = conn is None
    active_conn = psycopg.connect(dsn) if conn is None else conn
    try:
        if own_conn:
            active_conn.isolation_level = IsolationLevel.REPEATABLE_READ
        with active_conn.transaction(), active_conn.cursor() as cur:
            cur.execute("SELECT generation FROM bench_publication.active WHERE singleton;")
            gen_row = cur.fetchone()
            if gen_row is None:
                raise RuntimeError("bench_publication.active row is missing")
            generation = int(gen_row[0])

            cur.execute(
                """
                SELECT a.id
                FROM public.model_aliases a
                JOIN public.model_versions mv ON mv.id = a.model_version_id
                JOIN public.models m ON m.id = mv.model_id
                WHERE m.is_published = TRUE
                  AND mv.is_current = TRUE
                  AND length(btrim(a.raw_identifier)) BETWEEN 1 AND 200
                ORDER BY a.id;
                """
            )
            alias_ids = [row[0] for row in cur.fetchall()]

            cur.execute(
                "SELECT bench_publication.capture(%s, %s, %s::uuid[], %s::uuid[]);",
                (request_key, generation, alias_ids, selected_batches),
            )
            rel_row = cur.fetchone()
            if rel_row is None or not isinstance(rel_row[0], uuid.UUID):
                raise RuntimeError("bench_publication.capture returned no release ID")
            return rel_row[0]
    finally:
        if own_conn:
            active_conn.close()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("submission", type=Path, help="Path to a .v1.json ResearchSubmission file")
    parser.add_argument("--validate-only", action="store_true", help="Validate without DB access")
    parser.add_argument("--dsn", default=None, help="Postgres introspection/admin DSN")
    parser.add_argument("--source-slug", default=None, help="Override derived source_slug")
    parser.add_argument("--idempotency-key", default=None, help="Override batch idempotency_key")
    parser.add_argument(
        "--publish-models",
        action="store_true",
        help="Mark imported approved models is_published=TRUE",
    )
    parser.add_argument(
        "--capture-publication",
        action="store_true",
        help="Capture a staged bench_publication release after import",
    )
    parser.add_argument("--publication-key", default=None, help="Override publication request_key")
    args = parser.parse_args(argv)

    try:
        handoff = load_and_validate_v1_submission(args.submission, source_slug=args.source_slug)
    except (OSError, ValidationError, ValueError) as exc:
        raise SystemExit(f"v1 validation failed: {exc}") from exc

    if args.validate_only:
        print(
            json.dumps(
                {
                    "status": "valid",
                    "source_slug": handoff.source_slug,
                    "sha256": handoff.sha256_checksum,
                    "permission": handoff.submission.artifact.permission,
                    "redistribution_allowed": handoff.redistribution_allowed,
                    "models": len(handoff.submission.models),
                    "observations": len(handoff.submission.observations),
                },
                separators=(",", ":"),
            )
        )
        return

    try:
        dsn = _resolve_introspection_dsn(args.dsn)
        result = ingest_v1_to_postgres(
            dsn=dsn,
            handoff=handoff,
            idempotency_key=args.idempotency_key,
            publish_models=args.publish_models,
            capture_publication=args.capture_publication,
            publication_key=args.publication_key,
        )
    except (RuntimeError, ValueError, psycopg.Error) as exc:
        raise SystemExit(f"v1 import failed: {exc}") from exc

    print(
        json.dumps(
            {
                "status": "imported",
                "source_slug": result.source_slug,
                "sha256": result.sha256_checksum,
                "snapshot_id": str(result.snapshot_id),
                "batch_id": str(result.batch_id),
                "redistribution_allowed": result.redistribution_allowed,
                "observations_processed": result.observations_processed,
                "eval_runs_total": result.eval_runs_total,
                "benchmark_results_total": result.benchmark_results_total,
                "publication_release_id": (
                    str(result.publication_release_id) if result.publication_release_id else None
                ),
            },
            separators=(",", ":"),
        )
    )


if __name__ == "__main__":
    main()
