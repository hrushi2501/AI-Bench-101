from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
ALIASES_PATH = Path(__file__).resolve().parent / "model_aliases.json"


def load_alias_lookup() -> dict[str, str]:
    raw = json.loads(ALIASES_PATH.read_text(encoding="utf-8"))
    lookup: dict[str, str] = {}
    for canonical, variants in raw["aliases"].items():
        for variant in variants:
            lookup[variant.strip().lower()] = canonical
    return lookup


def normalize_model(raw_name: str, lookup: dict[str, str]) -> str | None:
    """Exact alias matching against canonical model alias lookup."""
    cleaned = raw_name.strip().lower()
    return lookup.get(cleaned)


def compute_six_factor_score(
    coverage_pct: float,
    method_quality: float,
    comparability: float,
    task_relevance: float,
    recency: float,
    discrimination: float,
    redundancy_penalty: float = 0.0,
) -> float:
    raw = (
        0.30 * coverage_pct
        + 0.20 * method_quality
        + 0.15 * comparability
        + 0.15 * task_relevance
        + 0.10 * recency
        + 0.10 * discrimination
    )
    return round(max(0.0, raw - redundancy_penalty), 2)


def evaluate_cohort_coverage(
    records: list[dict[str, Any]],
    benchmark_version_slug: str,
    cohort_models: list[str],
    protocol_slug: str | None = None,
) -> dict[str, Any]:
    """Protocol-aware coverage evaluation over a defined cohort population."""
    def matches_benchmark(r: dict[str, Any]) -> bool:
        if r.get("benchmark_version_slug") != benchmark_version_slug:
            return False
        return protocol_slug is None or r.get("protocol_slug") == protocol_slug

    evaluated = {
        r["canonical_model_version"]
        for r in records
        if matches_benchmark(r)
        and r.get("canonical_model_version") in cohort_models
    }
    comparable = {
        r["canonical_model_version"]
        for r in records
        if matches_benchmark(r)
        and r.get("canonical_model_version") in cohort_models
        and r.get("metric_value") is not None
        and r.get("redistribution_allowed", False) is True
    }
    eligible = len(cohort_models)
    cov_pct = round(100.0 * len(comparable) / eligible, 2) if eligible else 0.0
    res: dict[str, Any] = {
        "benchmark_version_slug": benchmark_version_slug,
        "eligible_models": eligible,
        "evaluated_models": len(evaluated),
        "comparable_public_models": len(comparable),
        "coverage_pct": cov_pct,
    }
    if protocol_slug is not None:
        res["protocol_slug"] = protocol_slug
    return res


if __name__ == "__main__":
    lookup = load_alias_lookup()
    print(f"Loaded {len(lookup)} canonical model alias mappings.")
