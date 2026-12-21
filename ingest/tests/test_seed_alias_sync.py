from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ALIASES_JSON_PATH = ROOT / "ingest" / "model_aliases.json"
SEED_MODELS_SQL_PATH = ROOT / "seeds" / "02_seed_models_cohorts_aliases.sql"
SCHEMA_SQL_PATH = ROOT / "research" / "05-upgradable-db-schema.sql"


def _parse_seed_model_versions(sql_text: str) -> dict[str, dict[str, float | int | str | None]]:
    block_match = re.search(
        r"INSERT INTO model_versions\b.*?FROM\s*\(VALUES(?P<body>.*?)\)\s*AS\s+v\(",
        sql_text,
        flags=re.DOTALL | re.IGNORECASE,
    )
    assert block_match is not None, "Could not locate model_versions VALUES block in seed SQL"
    body = block_match.group("body")

    row_pattern = re.compile(
        r"\(\s*'(?P<mod_slug>[^']+)'\s*,\s*'(?P<ver_slug>[^']+)'\s*,\s*'(?P<label>[^']+)'\s*,"
        r"\s*(?P<ctx>NULL|\d+)\s*,\s*(?P<total_b>NULL(?:::numeric)?|\d+(?:\.\d+)?)\s*,"
        r"\s*(?P<active_b>NULL(?:::numeric)?|\d+(?:\.\d+)?)\s*\)"
    )

    versions: dict[str, dict[str, float | int | str | None]] = {}
    for m in row_pattern.finditer(body):
        total_raw = m.group("total_b")
        active_raw = m.group("active_b")
        ctx_raw = m.group("ctx")
        versions[m.group("ver_slug")] = {
            "model_slug": m.group("mod_slug"),
            "version_label": m.group("label"),
            "context_window": None if ctx_raw == "NULL" else int(ctx_raw),
            "total_params_b": None if total_raw.startswith("NULL") else float(total_raw),
            "active_params_b": None if active_raw.startswith("NULL") else float(active_raw),
        }
    return versions


def _parse_seed_model_aliases(sql_text: str) -> list[tuple[str, str, str]]:
    block_match = re.search(
        r"INSERT INTO model_aliases\b.*?FROM\s*\(VALUES(?P<body>.*?)\)\s*AS\s+a\(",
        sql_text,
        flags=re.DOTALL | re.IGNORECASE,
    )
    assert block_match is not None, "Could not locate model_aliases VALUES block in seed SQL"
    body = block_match.group("body")

    row_pattern = re.compile(
        r"\(\s*'(?P<ver_slug>[^']+)'\s*,\s*'(?P<src>[^']+)'\s*,\s*'(?P<raw_id>[^']+)'\s*\)"
    )
    return [
        (m.group("ver_slug"), m.group("src"), m.group("raw_id"))
        for m in row_pattern.finditer(body)
    ]


def _classify_local_16gb_tier(total_params_b: float | None) -> str | None:
    if total_params_b is None:
        return None
    if total_params_b <= 14.0:
        return "ideal_16gb"
    if total_params_b <= 15.0:
        return "borderline_16gb"
    return "exceeds_16gb"


def test_seed_sql_tuple_counts_match_expected() -> None:
    sql_text = SEED_MODELS_SQL_PATH.read_text(encoding="utf-8")
    versions = _parse_seed_model_versions(sql_text)
    aliases = _parse_seed_model_aliases(sql_text)

    assert len(versions) == 44
    assert len(aliases) == 92


def test_model_aliases_json_100_percent_synced_with_seed_sql() -> None:
    raw_aliases: dict[str, dict[str, list[str]]] = json.loads(
        ALIASES_JSON_PATH.read_text(encoding="utf-8")
    )
    aliases_map = raw_aliases["aliases"]
    assert len(aliases_map) == 29

    sql_text = SEED_MODELS_SQL_PATH.read_text(encoding="utf-8")
    versions = _parse_seed_model_versions(sql_text)
    seed_aliases = _parse_seed_model_aliases(sql_text)

    seed_variants_by_version: dict[str, set[str]] = {}
    for ver_slug, _src, raw_id in seed_aliases:
        seed_variants_by_version.setdefault(ver_slug, set()).add(raw_id)

    for canonical_slug, variants in aliases_map.items():
        assert canonical_slug in versions, f"{canonical_slug} missing from seed model_versions"
        assert canonical_slug in seed_variants_by_version, (
            f"{canonical_slug} missing from seed model_aliases"
        )
        for variant in variants:
            assert variant in seed_variants_by_version[canonical_slug], (
                f"Variant {variant!r} for {canonical_slug} missing from seed model_aliases"
            )


def test_local_16gb_parameter_threshold_guards_and_no_over_14b_ideal() -> None:
    sql_text = SEED_MODELS_SQL_PATH.read_text(encoding="utf-8")
    versions = _parse_seed_model_versions(sql_text)

    # Seed must not statically attach local_16gb_ideal or ideal_16gb to any model_version
    assert "INSERT INTO model_version_capabilities" not in sql_text
    assert "ideal_16gb" not in sql_text

    for ver_slug, row in versions.items():
        total_b = row["total_params_b"]
        assert total_b is None or isinstance(total_b, float)
        tier = _classify_local_16gb_tier(total_b)
        if total_b is not None and total_b > 14.0:
            assert tier != "ideal_16gb", f"{ver_slug} ({total_b}B) wrongly classified ideal_16gb"

    def params_b(slug: str) -> float | None:
        val = versions[slug]["total_params_b"]
        assert val is None or isinstance(val, float)
        return val

    # Explicit boundary checks for borderline (>14.0 and <=15.0) and MoE models
    assert _classify_local_16gb_tier(params_b("qwen3-14b")) == "borderline_16gb"
    assert _classify_local_16gb_tier(params_b("phi-4")) == "borderline_16gb"
    assert _classify_local_16gb_tier(params_b("qwen2.5-coder-14b")) == "borderline_16gb"
    assert _classify_local_16gb_tier(params_b("deepseek-r1-distill-qwen-14b")) == "borderline_16gb"
    assert _classify_local_16gb_tier(params_b("gemma-4-26b-a4b")) == "exceeds_16gb"
    assert _classify_local_16gb_tier(params_b("qwen3-8b")) == "ideal_16gb"
    assert _classify_local_16gb_tier(params_b("gemma-3-12b-it")) == "ideal_16gb"


def test_public_models_catalog_view_case_logic_in_schema_sql() -> None:
    schema_sql = SCHEMA_SQL_PATH.read_text(encoding="utf-8")
    view_match = re.search(
        r"CREATE OR REPLACE VIEW public_models_catalog\b.*?;",
        schema_sql,
        flags=re.DOTALL | re.IGNORECASE,
    )
    assert view_match is not None
    view_sql = view_match.group(0)

    assert "WITH (security_invoker = true)" in view_sql
    assert "mv.is_current = TRUE" in view_sql
    assert re.search(
        r"CASE\s+"
        r"WHEN\s+mv\.total_params_b\s+IS\s+NULL\s+THEN\s+NULL\s+"
        r"WHEN\s+mv\.total_params_b\s*<=\s*14\.0\s+THEN\s+'ideal_16gb'\s+"
        r"WHEN\s+mv\.total_params_b\s*<=\s*15\.0\s+THEN\s+'borderline_16gb'\s+"
        r"ELSE\s+'exceeds_16gb'\s+"
        r"END\s+AS\s+local_16gb_tier",
        view_sql,
        flags=re.IGNORECASE,
    )
