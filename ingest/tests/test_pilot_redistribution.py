from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path
from typing import Any, Protocol, cast

import pytest

ROOT = Path(__file__).resolve().parents[2]
INGEST_DIR = ROOT / "ingest"
PILOT_DIR = ROOT / "pilot"
GENERATOR_PATH = PILOT_DIR / "generate_pilot_outputs.py"
LIVE_RECORDS_PATH = PILOT_DIR / "public_pilot_records.json"


class CoverageEngineModule(Protocol):
    def load_alias_lookup(self) -> dict[str, str]: ...

    def normalize_model(self, raw_name: str, lookup: dict[str, str]) -> str | None: ...


class PilotGeneratorModule(Protocol):
    PILOT_DIR: Path
    RECORDS_PATH: Path
    FRONTIER_COHORT: list[str]
    LOCAL_16GB_COHORT: list[str]

    def main(self) -> None: ...


def _load_coverage_engine() -> CoverageEngineModule:
    spec = importlib.util.spec_from_file_location(
        "bench101_coverage_engine", INGEST_DIR / "coverage_engine.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return cast(CoverageEngineModule, module)


def _load_pilot_generator() -> PilotGeneratorModule:
    spec = importlib.util.spec_from_file_location("pilot_generate_pilot_outputs", GENERATOR_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return cast(PilotGeneratorModule, module)


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _run_generator_in_tmp(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    records: list[dict[str, Any]],
) -> PilotGeneratorModule:
    mod = _load_pilot_generator()
    tmp_records = tmp_path / "live_pilot_records.json"
    tmp_records.write_text(json.dumps(records, indent=2), encoding="utf-8")
    monkeypatch.setattr(mod, "PILOT_DIR", tmp_path)
    monkeypatch.setattr(mod, "RECORDS_PATH", tmp_records)
    mod.main()
    return mod


def test_all_public_pilot_records_normalize_to_canonical_slugs() -> None:
    coverage_engine = _load_coverage_engine()
    lookup = coverage_engine.load_alias_lookup()
    records: list[dict[str, Any]] = json.loads(LIVE_RECORDS_PATH.read_text(encoding="utf-8"))
    assert len(records) == 22
    assert all(record["redistribution_allowed"] for record in records)

    unresolved = [
        r["raw_model_name"]
        for r in records
        if coverage_engine.normalize_model(r["raw_model_name"], lookup) is None
    ]
    assert unresolved == []


def test_pilot_generator_live_records_quarantine_and_evidence(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    tracked_outputs = [
        PILOT_DIR / "coverage_report.md",
        PILOT_DIR / "task_fit_summaries.json",
        PILOT_DIR / "task_fit_summaries.md",
    ]
    before_hashes = {p: _sha256(p) for p in tracked_outputs}

    records: list[dict[str, Any]] = json.loads(LIVE_RECORDS_PATH.read_text(encoding="utf-8"))
    records.extend({
        "benchmark_version_slug": "livebench-2-0-2026-11-06",
        "protocol_slug": "livebench-2-0-highest-effort-2026-11-06",
        "raw_model_name": record["raw_model_name"],
        "metric_slug": "livebench_2_weighted_v2026_11",
        "metric_value": 0,
        "redistribution_allowed": False,
    } for record in list(records)
        if record["benchmark_version_slug"] == "lmarena-agent-capability-2026-11")
    mod = _run_generator_in_tmp(monkeypatch, tmp_path, records)

    # Repo pilot/ outputs must remain completely untouched
    after_hashes = {p: _sha256(p) for p in tracked_outputs}
    assert after_hashes == before_hashes

    coverage_md = (tmp_path / "coverage_report.md").read_text(encoding="utf-8")
    coverage_rows = [line for line in coverage_md.splitlines() if line.startswith("| `")]
    assert len(coverage_rows) == 5

    livebench_rows = [row for row in coverage_rows if "`livebench-2-0-2026-11-06`" in row]
    assert len(livebench_rows) == 2
    for row in livebench_rows:
        cells = [c.strip() for c in row.strip("|").split("|")]
        assert cells[5] == "0"  # Comparable Public
        assert cells[6] == "**0.0%**"  # Coverage %

    lmarena_rows = [row for row in coverage_rows if "`lmarena-agent-capability-2026-11`" in row]
    assert len(lmarena_rows) == 1
    lm_cells = [c.strip() for c in lmarena_rows[0].strip("|").split("|")]
    assert lm_cells[3:7] == ["13", "13", "13", "**100.0%**"]

    bfcl_local_rows = [
        row
        for row in coverage_rows
        if "`bfcl-v4-2026-04`" in row and "`pilot_local_16gb_models_2026`" in row
    ]
    assert len(bfcl_local_rows) == 1
    bf_cells = [c.strip() for c in bfcl_local_rows[0].strip("|").split("|")]
    assert bf_cells[3:7] == ["4", "4", "4", "**100.0%**"]

    summaries: list[dict[str, Any]] = json.loads(
        (tmp_path / "task_fit_summaries.json").read_text(encoding="utf-8")
    )
    assert len(summaries) == 17
    by_slug = {s["model_version_slug"]: s for s in summaries}

    for slug in mod.FRONTIER_COHORT:
        entry = by_slug[slug]
        assert "livebench-2-0-2026-11-06" in entry["limits"]
        assert "quarantined" in entry["limits"].lower()
        assert len(entry["evidence"]) == 1
        assert entry["evidence"][0].startswith("LMArena Agent:")
        assert "livebench" not in entry["best_supported"].lower()
        assert "livebench" not in entry["tradeoffs"].lower()
        assert all("livebench" not in ev.lower() for ev in entry["evidence"])

    for slug in mod.LOCAL_16GB_COHORT:
        entry = by_slug[slug]
        assert len(entry["evidence"]) == 1
        assert entry["evidence"][0].startswith("BFCL v4:")


def test_synthetic_quarantined_sentinel_never_leaks_into_summaries(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    sentinel_score = 99.987
    synthetic_records: list[dict[str, Any]] = [
        {
            "benchmark_version_slug": "livebench-2-0-2026-11-06",
            "protocol_slug": "livebench-2-0-highest-effort-2026-11-06",
            "raw_model_name": "Gemini 4 Neon",
            "metric_slug": "livebench_2_weighted_v2026_11",
            "metric_value": sentinel_score,
            "redistribution_allowed": False,
        },
        {
            "benchmark_version_slug": "lmarena-agent-capability-2026-11",
            "protocol_slug": "lmarena-agent-capability-2026-11-standard",
            "raw_model_name": "Gemini 4 Neon (High)",
            "metric_slug": "elo_rating",
            "metric_value": 1300.5,
            "ci_lower": 1280.0,
            "ci_upper": 1320.0,
            "sample_size": 500,
            "redistribution_allowed": True,
        },
        {
            "benchmark_version_slug": "bfcl-v4-2026-04",
            "protocol_slug": "bfcl-v4-2026-04-standard",
            "raw_model_name": "Qwen3-14B (FC)",
            "metric_slug": "accuracy_pct",
            "metric_value": 41.5,
            "latency_mean_s": 4.5,
            "cost_usd": 3.38,
            "redistribution_allowed": True,
        },
    ]

    _run_generator_in_tmp(monkeypatch, tmp_path, synthetic_records)

    summaries_text = (tmp_path / "task_fit_summaries.json").read_text(encoding="utf-8")
    summaries_md = (tmp_path / "task_fit_summaries.md").read_text(encoding="utf-8")
    coverage_md = (tmp_path / "coverage_report.md").read_text(encoding="utf-8")

    # Quarantined sentinel score must never leak into any generated artifact
    assert str(sentinel_score) not in summaries_text
    assert str(sentinel_score) not in summaries_md
    assert str(sentinel_score) not in coverage_md

    summaries: list[dict[str, Any]] = json.loads(summaries_text)
    by_slug = {s["model_version_slug"]: s for s in summaries}

    assert "1300.5" in by_slug["gemini-4-neon"]["evidence"][0]
    assert "livebench-2-0-2026-11-06" in by_slug["gemini-4-neon"]["limits"]
    assert "quarantined" in by_slug["gemini-4-neon"]["limits"].lower()
    assert "41.5" in by_slug["qwen3-14b"]["evidence"][0]
