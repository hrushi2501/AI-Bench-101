from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

ProvenanceTier = Literal["standardized_harness", "third_party_leaderboard", "self_reported"]
ConfidenceLevel = Literal["high", "medium", "low", "insufficient"]


class SourceSnapshot(BaseModel):
    source_slug: str
    source_url: str
    source_version: str
    license_slug: str
    redistribution_allowed: bool
    attribution_text: str
    sha256_checksum: str
    fetched_at: datetime


class EvalResultRecord(BaseModel):
    benchmark_version_slug: str
    protocol_slug: str
    raw_model_name: str
    canonical_model_version: str | None = None
    reasoning_effort: str | None = None
    metric_slug: str
    metric_value: float | None = None
    ci_lower: float | None = None
    ci_upper: float | None = None
    sample_size: int | None = None
    evaluated_at: date
    provenance_tier: ProvenanceTier
    source_snapshot: str


class CoverageReportRow(BaseModel):
    benchmark_version_slug: str
    cohort_slug: str
    eligible_models: int
    evaluated_models: int
    comparable_public_models: int
    coverage_pct: float
    six_factor_score: float = Field(ge=0.0, le=100.0)
    selection_tier: Literal["default_comparison", "specialist", "historical"]


class TaskFitSummary(BaseModel):
    model_version_slug: str
    task_category_slug: str
    best_supported: str
    tradeoffs: str
    limits: str
    confidence: ConfidenceLevel
    evidence_metrics: list[str]
