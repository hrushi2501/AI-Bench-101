from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "ingest"))
from coverage_engine import (
    compute_six_factor_score,
    evaluate_cohort_coverage,
    load_alias_lookup,
    normalize_model,
)

ROOT = Path(__file__).resolve().parent.parent
PILOT_DIR = ROOT / "pilot"
RECORDS_PATH = PILOT_DIR / "public_pilot_records.json"

FRONTIER_COHORT = [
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
]

LOCAL_16GB_COHORT = [
    "qwen3-14b",
    "qwen3-8b",
    "gemma-3-12b-it",
    "phi-4",
]

# Benchmark methodology rubrics use the 0–100 scale in research/00-methodology-and-rubric.md.
BENCHMARK_RUBRICS: dict[str, dict[str, float]] = {
    "livebench-2-0-2026-11-06": {
        "method_quality": 92.0,
        "comparability": 95.0,
        "task_relevance": 95.0,
        "recency": 95.0,
        "discrimination": 92.0,
    },
    "lmarena-agent-capability-2026-11": {
        "method_quality": 80.0,
        "comparability": 82.0,
        "task_relevance": 90.0,
        "recency": 95.0,
        "discrimination": 88.0,
    },
    "bfcl-v4-2026-04": {
        "method_quality": 88.0,
        "comparability": 90.0,
        "task_relevance": 85.0,
        "recency": 65.0,
        "discrimination": 80.0,
    },
}

BENCHMARK_EVAL_CONFIGS: list[dict[str, Any]] = [
    {
        "benchmark_version_slug": "livebench-2-0-2026-11-06",
        "protocol_slug": "livebench-2-0-highest-effort-2026-11-06",
        "cohort_slug": "pilot_active_frontier_llms_2026",
        "cohort_models": FRONTIER_COHORT,
    },
    {
        "benchmark_version_slug": "lmarena-agent-capability-2026-11",
        "protocol_slug": "lmarena-agent-capability-2026-11-standard",
        "cohort_slug": "pilot_active_frontier_llms_2026",
        "cohort_models": FRONTIER_COHORT,
    },
    {
        "benchmark_version_slug": "bfcl-v4-2026-04",
        "protocol_slug": "bfcl-v4-2026-04-standard",
        "cohort_slug": "pilot_active_frontier_llms_2026",
        "cohort_models": FRONTIER_COHORT,
    },
    {
        "benchmark_version_slug": "bfcl-v4-2026-04",
        "protocol_slug": "bfcl-v4-2026-04-standard",
        "cohort_slug": "pilot_local_16gb_models_2026",
        "cohort_models": LOCAL_16GB_COHORT,
    },
    {
        "benchmark_version_slug": "livebench-2-0-2026-11-06",
        "protocol_slug": "livebench-2-0-highest-effort-2026-11-06",
        "cohort_slug": "pilot_local_16gb_models_2026",
        "cohort_models": LOCAL_16GB_COHORT,
    },
]


def main() -> None:
    lookup = load_alias_lookup()
    raw_records: list[dict[str, Any]] = json.loads(RECORDS_PATH.read_text(encoding="utf-8"))

    normalized: list[dict[str, Any]] = []
    for r in raw_records:
        canonical = normalize_model(r["raw_model_name"], lookup)
        entry = dict(r)
        entry["canonical_model_version"] = canonical
        normalized.append(entry)

    # Evaluate real protocol-aware coverage against defined cohorts
    cov_rows: list[dict[str, Any]] = []
    for cfg in BENCHMARK_EVAL_CONFIGS:
        bv = cfg["benchmark_version_slug"]
        proto = cfg["protocol_slug"]
        c_slug = cfg["cohort_slug"]
        cohort = cfg["cohort_models"]
        rubric = BENCHMARK_RUBRICS[bv]

        c = evaluate_cohort_coverage(normalized, bv, cohort, protocol_slug=proto)
        score = compute_six_factor_score(
            coverage_pct=c["coverage_pct"],
            method_quality=rubric["method_quality"],
            comparability=rubric["comparability"],
            task_relevance=rubric["task_relevance"],
            recency=rubric["recency"],
            discrimination=rubric["discrimination"],
        )
        tier = "default_comparison" if c["coverage_pct"] >= 40.0 and score >= 65.0 else "specialist"
        c["protocol_slug"] = proto
        c["cohort_slug"] = c_slug
        c["six_factor_score"] = score
        c["selection_tier"] = tier
        cov_rows.append(c)

    # Generate evidence-backed task-fit summaries strictly filtered by redistribution_allowed
    summaries: list[dict[str, Any]] = []
    for model_slug in FRONTIER_COHORT + LOCAL_16GB_COHORT:
        recs = [r for r in normalized if r["canonical_model_version"] == model_slug]
        if not recs:
            continue

        # Filter strictly for redistributable evidence (RLS fail-closed publication rule)
        public_recs = [r for r in recs if r.get("redistribution_allowed", False) is True]
        quarantined_recs = [r for r in recs if r.get("redistribution_allowed", False) is False]

        lm = next(
            (
                r
                for r in public_recs
                if r["benchmark_version_slug"] == "lmarena-agent-capability-2026-11"
            ),
            None,
        )
        bf = next(
            (r for r in public_recs if r["benchmark_version_slug"] == "bfcl-v4-2026-04"), None
        )

        ev: list[str] = []
        strengths: list[str] = []
        tradeoffs: list[str] = []
        limits: list[str] = []

        if lm:
            ev.append(
                f"LMArena Agent: {lm['metric_value']} Elo "
                f"(95% CI {lm['ci_lower']}–{lm['ci_upper']}, n={lm['sample_size']})"
            )
            if lm["metric_value"] >= 1250:
                strengths.append(f"High blind human-preference Elo ({lm['metric_value']})")
            elif lm["metric_value"] >= 1150:
                strengths.append(f"Strong human-preference Elo ({lm['metric_value']})")

        if bf:
            ev.append(
                f"BFCL v4: {bf['metric_value']}% (latency {bf['latency_mean_s']}s, "
                f"cost ${bf['cost_usd']})"
            )
            if bf["latency_mean_s"] > 20:
                tradeoffs.append(
                    f"High tool-calling mean latency ({bf['latency_mean_s']}s on BFCL v4)"
                )
            if bf["metric_value"] >= 40.0:
                strengths.append(
                    f"Solid local tool-calling accuracy ({bf['metric_value']}% on BFCL v4)"
                )

        # Documentation of evidence limits and quarantined benchmarks
        if quarantined_recs:
            q_names = ", ".join(
                sorted({r.get("benchmark_version_slug", "unknown") for r in quarantined_recs})
            )
            limits.append(
                f"Non-redistributable evaluation ({q_names}) quarantined "
                "pending explicit licensing clearance."
            )

        if len(public_recs) < 2:
            limits.append(
                "Only 1 redistributable pilot benchmark available; "
                "cross-suite verification incomplete."
            )
        if not bf and model_slug in FRONTIER_COHORT:
            limits.append(
                "Not yet evaluated on BFCL v4 "
                "(Apr 2026 snapshot predates Nov 2026 frontier releases)."
            )

        conf = "high" if len(public_recs) >= 3 else ("medium" if len(public_recs) == 2 else "low")
        summaries.append(
            {
                "model_version_slug": model_slug,
                "confidence": conf,
                "best_supported": "; ".join(strengths)
                if strengths
                else "Baseline open-weight/local utility.",
                "tradeoffs": "; ".join(tradeoffs)
                if tradeoffs
                else "Verify deployment latency and pricing per host.",
                "limits": "; ".join(limits) if limits else "No major evidence gaps in pilot scope.",
                "evidence": ev,
            }
        )

    # Write coverage_report.md
    cov_lines = [
        "# Pilot Benchmark Coverage Report (Live 2026-11 Data)",
        "",
        f"- **Generated:** {datetime.now(UTC).isoformat()}",
        "- **Sources:** LiveBench 2.0 (`2026-11-06`, CC BY-SA 4.0 Fail-Closed), "
        "LMArena `agent_capability` (`2026-11-18`, CC BY 4.0), BFCL v4 (`2026-04-12`, Apache-2.0)",
        "- **RLS Redistribution Gating:** Non-redistributable sources have "
        "`comparable_public_models = 0` and are excluded from public coverage.",
        "",
        "| Benchmark Version | Protocol | Cohort | Eligible | Evaluated | Comparable Public | "
        "Coverage % | 6-Factor Score | Tier |",
        "| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |",
    ]
    for c in cov_rows:
        cov_lines.append(
            f"| `{c['benchmark_version_slug']}` | `{c['protocol_slug']}` | `{c['cohort_slug']}` | "
            f"{c['eligible_models']} | {c['evaluated_models']} "
            f"| {c['comparable_public_models']} | **{c['coverage_pct']}%** "
            f"| {c['six_factor_score']} | `{c['selection_tier']}` |"
        )
    (PILOT_DIR / "coverage_report.md").write_text("\n".join(cov_lines) + "\n", encoding="utf-8")

    # Write task_fit_summaries.json and .md
    (PILOT_DIR / "task_fit_summaries.json").write_text(
        json.dumps(summaries, indent=2), encoding="utf-8"
    )
    tf_lines = [
        "# Pilot Evidence-Backed Task-Fit Summaries (Live 2026-11 Data)",
        "",
        "> **Notice:** Filtered strictly by `redistribution_allowed = true`. "
        "LiveBench 2.0 scores are quarantined from public synthesis.",
        "",
        "| Model | Confidence | Best-Supported | Trade-Offs | Limits | Public Evidence |",
        "| :--- | :---: | :--- | :--- | :--- | :--- |",
    ]
    for s in summaries:
        ev_str = "; ".join(s["evidence"]) if s["evidence"] else "None (Quarantined/Pending)"
        tf_lines.append(
            f"| `{s['model_version_slug']}` | `{s['confidence']}` | {s['best_supported']} "
            f"| {s['tradeoffs']} | {s['limits']} | {ev_str} |"
        )
    (PILOT_DIR / "task_fit_summaries.md").write_text("\n".join(tf_lines) + "\n", encoding="utf-8")
    print(
        f"Generated coverage_report.md ({len(cov_rows)} rows) and "
        f"task_fit_summaries ({len(summaries)} models)."
    )


if __name__ == "__main__":
    main()
