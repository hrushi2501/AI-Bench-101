from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any, cast

import pytest
from ingest import coverage_engine, models
from pydantic import ValidationError


def test_load_alias_lookup_maps_all_canonical_models() -> None:
    lookup = coverage_engine.load_alias_lookup()
    assert len(set(lookup.values())) == 29
    assert all(k == k.strip().lower() for k in lookup)
    assert lookup["gemini 4 neon (high)"] == "gemini-4-neon"
    assert lookup["qwen3-14b (fc)"] == "qwen3-14b"


def test_normalize_model_exact_matching_and_collision_rejection() -> None:
    lookup = coverage_engine.load_alias_lookup()

    # Exact case-insensitive and whitespace-trimmed matches succeed
    assert coverage_engine.normalize_model("  Gemini 4 Neon (High)  ", lookup) == "gemini-4-neon"
    assert coverage_engine.normalize_model("QWEN3-14B (FC)", lookup) == "qwen3-14b"
    assert coverage_engine.normalize_model("gpt-6.2-astra", lookup) == "gpt-6.2-astra"

    # Prefix, suffix, substring collisions, and empty strings return None
    assert coverage_engine.normalize_model("", lookup) is None
    assert coverage_engine.normalize_model("   ", lookup) is None
    assert coverage_engine.normalize_model("GPT-6.2 Astra Mini", lookup) is None
    assert coverage_engine.normalize_model("GPT-6.2", lookup) is None
    assert coverage_engine.normalize_model("Qwen3-14B-Instruct", lookup) is None
    assert coverage_engine.normalize_model("Phi-4-mini", lookup) is None
    assert coverage_engine.normalize_model("claude-opus-5.5-turbo", lookup) is None


def test_evaluate_cohort_coverage_protocol_isolation_and_redistribution() -> None:
    cohort = ["m1", "m2", "m3", "m4"]
    records: list[dict[str, Any]] = [
        # m1: valid redistributable on proto-a (plus duplicate to verify deduplication)
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-a",
            "canonical_model_version": "m1",
            "metric_value": 85.0,
            "redistribution_allowed": True,
        },
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-a",
            "canonical_model_version": "m1",
            "metric_value": 86.0,
            "redistribution_allowed": True,
        },
        # m2: evaluated on proto-a, but redistribution_allowed=False (must not be comparable)
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-a",
            "canonical_model_version": "m2",
            "metric_value": 90.0,
            "redistribution_allowed": False,
        },
        # m3: metric_value=0.0 is valid, but truthy int `1` fails `is True` check
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-a",
            "canonical_model_version": "m3",
            "metric_value": 0.0,
            "redistribution_allowed": 1,
        },
        # m4: metric_value=None (evaluated, not comparable)
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-a",
            "canonical_model_version": "m4",
            "metric_value": None,
            "redistribution_allowed": True,
        },
        # m3 on proto-b: valid redistributable with 0.0 score (tests protocol isolation)
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-b",
            "canonical_model_version": "m3",
            "metric_value": 0.0,
            "redistribution_allowed": True,
        },
        # Out-of-cohort model and other benchmark should be ignored
        {
            "benchmark_version_slug": "bench-v1",
            "protocol_slug": "proto-a",
            "canonical_model_version": "outside-model",
            "metric_value": 99.0,
            "redistribution_allowed": True,
        },
        {
            "benchmark_version_slug": "other-bench",
            "protocol_slug": "proto-a",
            "canonical_model_version": "m2",
            "metric_value": 99.0,
            "redistribution_allowed": True,
        },
    ]

    proto_a = coverage_engine.evaluate_cohort_coverage(
        records, "bench-v1", cohort, protocol_slug="proto-a"
    )
    assert proto_a == {
        "benchmark_version_slug": "bench-v1",
        "protocol_slug": "proto-a",
        "eligible_models": 4,
        "evaluated_models": 4,
        "comparable_public_models": 1,
        "coverage_pct": 25.0,
    }

    proto_b = coverage_engine.evaluate_cohort_coverage(
        records, "bench-v1", cohort, protocol_slug="proto-b"
    )
    assert proto_b == {
        "benchmark_version_slug": "bench-v1",
        "protocol_slug": "proto-b",
        "eligible_models": 4,
        "evaluated_models": 1,
        "comparable_public_models": 1,
        "coverage_pct": 25.0,
    }

    # protocol_slug=None aggregates across protocols and omits protocol_slug from output
    aggregated = coverage_engine.evaluate_cohort_coverage(
        records, "bench-v1", cohort, protocol_slug=None
    )
    assert "protocol_slug" not in aggregated
    assert aggregated == {
        "benchmark_version_slug": "bench-v1",
        "eligible_models": 4,
        "evaluated_models": 4,
        "comparable_public_models": 2,
        "coverage_pct": 50.0,
    }

    # Empty cohort gracefully yields 0.0 coverage without ZeroDivisionError
    empty = coverage_engine.evaluate_cohort_coverage(records, "bench-v1", [], protocol_slug=None)
    assert empty["eligible_models"] == 0
    assert empty["coverage_pct"] == 0.0


def test_compute_six_factor_score_weights_penalty_and_clamp() -> None:
    lmarena_score = coverage_engine.compute_six_factor_score(
        coverage_pct=100.0,
        method_quality=80.0,
        comparability=82.0,
        task_relevance=90.0,
        recency=95.0,
        discrimination=88.0,
    )
    assert lmarena_score == 90.1

    livebench_quarantined_score = coverage_engine.compute_six_factor_score(
        coverage_pct=0.0,
        method_quality=92.0,
        comparability=95.0,
        task_relevance=95.0,
        recency=95.0,
        discrimination=92.0,
    )
    assert livebench_quarantined_score == 65.6

    penalized = coverage_engine.compute_six_factor_score(
        coverage_pct=100.0,
        method_quality=80.0,
        comparability=82.0,
        task_relevance=90.0,
        recency=95.0,
        discrimination=88.0,
        redundancy_penalty=10.05,
    )
    assert penalized == 80.05

    clamped = coverage_engine.compute_six_factor_score(
        coverage_pct=10.0,
        method_quality=10.0,
        comparability=10.0,
        task_relevance=10.0,
        recency=10.0,
        discrimination=10.0,
        redundancy_penalty=25.0,
    )
    assert clamped == 0.0


def test_pydantic_models_validation() -> None:
    # models.py uses `from __future__ import annotations` which defers type
    # resolution.  Pydantic needs an explicit rebuild with the module's own
    # namespace so it can resolve `datetime`, `date`, etc.
    ns = vars(models)
    models.SourceSnapshot.model_rebuild(_types_namespace=ns)
    models.EvalResultRecord.model_rebuild(_types_namespace=ns)
    models.CoverageReportRow.model_rebuild(_types_namespace=ns)
    models.TaskFitSummary.model_rebuild(_types_namespace=ns)

    snap = models.SourceSnapshot(
        source_slug="lmarena-agent",
        source_url="https://example.invalid/lmarena",
        source_version="2026-11",
        license_slug="CC-BY-4.0",
        redistribution_allowed=True,
        attribution_text="LMArena CC BY 4.0",
        sha256_checksum="a" * 64,
        fetched_at=datetime(2026, 11, 20, tzinfo=UTC),
    )
    assert snap.redistribution_allowed is True

    rec = models.EvalResultRecord(
        benchmark_version_slug="lmarena-agent-capability-2026-11",
        protocol_slug="lmarena-agent-capability-2026-11-standard",
        raw_model_name="Gemini 4 Neon (High)",
        canonical_model_version="gemini-4-neon",
        metric_slug="elo_rating",
        metric_value=1332.7,
        ci_lower=1300.34,
        ci_upper=1365.05,
        sample_size=4238,
        evaluated_at=date(2026, 11, 18),
        provenance_tier="third_party_leaderboard",
        source_snapshot="lmarena-agent",
    )
    assert rec.metric_value == 1332.7

    row = models.CoverageReportRow(
        benchmark_version_slug="lmarena-agent-capability-2026-11",
        cohort_slug="pilot_active_frontier_llms_2026",
        eligible_models=13,
        evaluated_models=13,
        comparable_public_models=13,
        coverage_pct=100.0,
        six_factor_score=90.1,
        selection_tier="default_comparison",
    )
    assert row.six_factor_score == 90.1

    summary = models.TaskFitSummary(
        model_version_slug="gemini-4-neon",
        task_category_slug="general_chat_instruction",
        best_supported="High blind human-preference Elo",
        tradeoffs="Verify deployment latency",
        limits="Only 1 redistributable benchmark",
        confidence="low",
        evidence_metrics=["elo_rating"],
    )
    assert summary.confidence == "low"

    with pytest.raises(ValidationError):
        models.CoverageReportRow(
            benchmark_version_slug="b",
            cohort_slug="c",
            eligible_models=1,
            evaluated_models=1,
            comparable_public_models=1,
            coverage_pct=100.0,
            six_factor_score=100.1,
            selection_tier="default_comparison",
        )

    with pytest.raises(ValidationError):
        models.CoverageReportRow(
            benchmark_version_slug="b",
            cohort_slug="c",
            eligible_models=1,
            evaluated_models=1,
            comparable_public_models=1,
            coverage_pct=100.0,
            six_factor_score=-0.1,
            selection_tier="default_comparison",
        )

    with pytest.raises(ValidationError):
        models.EvalResultRecord(
            benchmark_version_slug="b",
            protocol_slug="p",
            raw_model_name="m",
            metric_slug="elo",
            evaluated_at=date(2026, 11, 18),
            provenance_tier=cast(Any, "unverified"),
            source_snapshot="s",
        )

    with pytest.raises(ValidationError):
        models.TaskFitSummary(
            model_version_slug="m",
            task_category_slug="t",
            best_supported="b",
            tradeoffs="tr",
            limits="l",
            confidence=cast(Any, "certain"),
            evidence_metrics=[],
        )
