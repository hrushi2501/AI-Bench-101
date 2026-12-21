#!/usr/bin/env python3
"""Check Bench 101 catalog URLs, model deprecations, and expiring promos.

Pure Python 3.11+ standard-library tool designed for GitHub Actions and local runs.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import os
import re
import socket
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

ISSUE_MARKER = "<!-- bench101:data-freshness -->"

MONTH_MAP = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}

URL_RE = re.compile(r"https?://[^\s<>'\"`\)]+")
ISO_DATE_RE = re.compile(r"\b(20\d{2})-(\d{2})-(\d{2})\b")
MONTH_DAY_YEAR_RE = re.compile(
    r"\b("
    r"Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?"
    r")\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,\s*(20\d{2}))?\b",
    re.IGNORECASE,
)

LIFECYCLE_KW_RE = re.compile(
    r"\b(?:deprecat\w*|shuts?\s*down|retir\w*|auto-?rout\w*|discontinu\w*|archiv\w*|closes?|eol|sunset\w*)\b",
    re.IGNORECASE,
)
PROMO_KW_RE = re.compile(
    r"\b(?:promo\w*|thru|through|until|ends?|expir\w*|doubles?|reverts?)\b",
    re.IGNORECASE,
)
PAST_STATUS_RE = re.compile(
    r"\b(?:deprecated|shut\s*down|retired|discontinued|archived)\b",
    re.IGNORECASE,
)
PROTECTED_DATE_COMMA_RE = re.compile(
    r"(\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
    r"\.?\s+\d{1,2}(?:st|nd|rd|th)?),\s*(20\d{2})\b",
    re.IGNORECASE,
)

IGNORED_HOSTS = {"example.com", "example.org", "example.net", "localhost", "127.0.0.1"}

USER_AGENT = (
    "Mozilla/5.0 (compatible; Bench101DataFreshness/1.0; +https://github.com/bench101)"
)


@dataclass(frozen=True)
class UrlCheckResult:
    url: str
    tier: str
    sources: list[str]
    status: str  # ok | redirect | dead | blocked
    http_status: int | None
    final_url: str | None
    detail: str


@dataclass(frozen=True)
class ExpirationFinding:
    model_slug: str
    category: str  # lifecycle | promo
    event_date: str
    days_remaining: int
    source_file: str
    line_number: int
    clause: str


@dataclass(frozen=True)
class SeedLifecycleFinding:
    source_file: str
    line_number: int
    model_slug: str
    lifecycle_status: str


def clean_url(raw: str) -> str:
    url = raw.strip().rstrip(".,;:!?]>\"'")
    # Balance unmatched trailing ')' from markdown links if any slipped through.
    while url.endswith(")") and url.count("(") < url.count(")"):
        url = url[:-1]
    return url


def is_checkable_url(url: str) -> bool:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return False
    host = parsed.hostname or ""
    if host in IGNORED_HOSTS or host.endswith(".local"):
        return False
    return True


def collect_seed_urls(repo_root: Path) -> dict[str, set[str]]:
    url_sources: dict[str, set[str]] = {}
    quoted_url_re = re.compile(r"'(https?://[^']+)'")
    for sql_file in sorted((repo_root / "seeds").glob("*.sql")):
        rel = sql_file.relative_to(repo_root).as_posix()
        text = sql_file.read_text(encoding="utf-8")
        for match in quoted_url_re.finditer(text):
            url = clean_url(match.group(1))
            if is_checkable_url(url):
                url_sources.setdefault(url, set()).add(rel)
    return url_sources


def collect_research_urls(repo_root: Path) -> dict[str, set[str]]:
    url_sources: dict[str, set[str]] = {}
    for md_file in sorted((repo_root / "research").rglob("*.md")):
        rel = md_file.relative_to(repo_root).as_posix()
        text = md_file.read_text(encoding="utf-8")
        for match in URL_RE.finditer(text):
            url = clean_url(match.group(0))
            if is_checkable_url(url):
                url_sources.setdefault(url, set()).add(rel)
    return url_sources


def normalize_for_redirect_compare(url: str) -> tuple[str, str, str]:
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    path = parsed.path.rstrip("/") or "/"
    return (host, path, parsed.query)


class _NoRedirectErrorHandler(urllib.request.HTTPErrorProcessor):
    pass


def _probe_single_request(url: str, method: str, timeout: float) -> tuple[int, str]:
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/json,*/*;q=0.8"}
    if method == "GET":
        headers["Range"] = "bytes=0-1023"
    req = urllib.request.Request(url, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status = getattr(resp, "status", resp.getcode())
        final_url = resp.geturl()
        if method == "GET":
            resp.read(256)
        return int(status), str(final_url)


def probe_url(url: str, tier: str, sources: set[str], timeout: float = 10.0) -> UrlCheckResult:
    sorted_sources = sorted(sources)
    last_http_status: int | None = None
    last_final_url: str | None = None

    for method in ("HEAD", "GET"):
        try:
            code, final_url = _probe_single_request(url, method, timeout)
            last_http_status = code
            last_final_url = final_url
            if 200 <= code < 300:
                if normalize_for_redirect_compare(final_url) != normalize_for_redirect_compare(url):
                    return UrlCheckResult(
                        url=url,
                        tier=tier,
                        sources=sorted_sources,
                        status="redirect",
                        http_status=code,
                        final_url=final_url,
                        detail=f"HTTP {code} redirected to {final_url}",
                    )
                return UrlCheckResult(
                    url=url,
                    tier=tier,
                    sources=sorted_sources,
                    status="ok",
                    http_status=code,
                    final_url=final_url,
                    detail=f"HTTP {code}",
                )
            if code in {403, 405, 501} and method == "HEAD":
                continue
            if code in {404, 410}:
                return UrlCheckResult(
                    url=url,
                    tier=tier,
                    sources=sorted_sources,
                    status="dead",
                    http_status=code,
                    final_url=final_url,
                    detail=f"HTTP {code}",
                )
            return UrlCheckResult(
                url=url,
                tier=tier,
                sources=sorted_sources,
                status="blocked",
                http_status=code,
                final_url=final_url,
                detail=f"HTTP {code}",
            )
        except urllib.error.HTTPError as exc:
            code = int(exc.code)
            last_http_status = code
            last_final_url = exc.geturl()
            if code in {403, 405, 501} and method == "HEAD":
                continue
            if code in {404, 410}:
                return UrlCheckResult(
                    url=url,
                    tier=tier,
                    sources=sorted_sources,
                    status="dead",
                    http_status=code,
                    final_url=last_final_url,
                    detail=f"HTTP {code}",
                )
            return UrlCheckResult(
                url=url,
                tier=tier,
                sources=sorted_sources,
                status="blocked",
                http_status=code,
                final_url=last_final_url,
                detail=f"HTTP {code} ({exc.reason})",
            )
        except urllib.error.URLError as exc:
            reason = exc.reason
            if isinstance(reason, (TimeoutError, socket.timeout)):
                return UrlCheckResult(
                    url=url,
                    tier=tier,
                    sources=sorted_sources,
                    status="blocked",
                    http_status=last_http_status,
                    final_url=last_final_url,
                    detail="Request timed out",
                )
            if isinstance(reason, socket.gaierror):
                return UrlCheckResult(
                    url=url,
                    tier=tier,
                    sources=sorted_sources,
                    status="dead",
                    http_status=last_http_status,
                    final_url=last_final_url,
                    detail=f"DNS resolution failed: {reason}",
                )
            if isinstance(reason, ConnectionRefusedError):
                return UrlCheckResult(
                    url=url,
                    tier=tier,
                    sources=sorted_sources,
                    status="dead",
                    http_status=last_http_status,
                    final_url=last_final_url,
                    detail=f"Connection refused: {reason}",
                )
            return UrlCheckResult(
                url=url,
                tier=tier,
                sources=sorted_sources,
                status="blocked",
                http_status=last_http_status,
                final_url=last_final_url,
                detail=f"URL error: {reason}",
            )
        except (TimeoutError, socket.timeout):
            return UrlCheckResult(
                url=url,
                tier=tier,
                sources=sorted_sources,
                status="blocked",
                http_status=last_http_status,
                final_url=last_final_url,
                detail="Request timed out",
            )
        except Exception as exc:  # noqa: BLE001
            return UrlCheckResult(
                url=url,
                tier=tier,
                sources=sorted_sources,
                status="blocked",
                http_status=last_http_status,
                final_url=last_final_url,
                detail=f"Probe error: {exc}",
            )

    return UrlCheckResult(
        url=url,
        tier=tier,
        sources=sorted_sources,
        status="blocked",
        http_status=last_http_status,
        final_url=last_final_url,
        detail="Unverified after HEAD/GET",
    )


def strip_markdown_emphasis(text: str) -> str:
    cleaned = text.replace("**", "").replace("`", "").replace("*", "")
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def split_clauses(cell_text: str) -> list[str]:
    placeholder = "__DATE_COMMA__"
    protected = PROTECTED_DATE_COMMA_RE.sub(rf"\1{placeholder}\2", cell_text)
    raw_parts = re.split(r"[;(),]+", protected)
    clauses: list[str] = []
    for part in raw_parts:
        restored = part.replace(placeholder, ", ").strip()
        if restored:
            clauses.append(restored)
    return clauses


def infer_year(month: int, day: int, today: dt.date) -> dt.date | None:
    year = today.year + 1 if month <= 2 and today.month >= 10 else today.year
    try:
        return dt.date(year, month, day)
    except ValueError:
        return None


def extract_dates_from_clause(clause: str, today: dt.date) -> list[dt.date]:
    dates: list[dt.date] = []
    for match in ISO_DATE_RE.finditer(clause):
        try:
            dates.append(dt.date(int(match.group(1)), int(match.group(2)), int(match.group(3))))
        except ValueError:
            continue
    for match in MONTH_DAY_YEAR_RE.finditer(clause):
        month = MONTH_MAP[match.group(1).lower()]
        day = int(match.group(2))
        year_str = match.group(3)
        if year_str:
            try:
                dates.append(dt.date(int(year_str), month, day))
            except ValueError:
                continue
        else:
            inferred = infer_year(month, day, today)
            if inferred is not None:
                dates.append(inferred)
    return dates


def extract_model_slug(cells: list[str]) -> str:
    for cell in cells[:3]:
        backtick = re.search(r"`([^`]+)`", cell)
        if backtick:
            return backtick.group(1).strip()
    for cell in cells[:2]:
        plain = strip_markdown_emphasis(cell)
        if plain:
            return plain
    return "unknown"


def scan_markdown_expirations(
    repo_root: Path, today: dt.date, window_days: int
) -> tuple[list[ExpirationFinding], list[ExpirationFinding]]:
    target_files: list[Path] = []
    models_dir = repo_root / "research" / "models"
    if models_dir.is_dir():
        for path in sorted(models_dir.glob("*.md")):
            if path.name in {"00-models-master-index.md", "08-accuracy-audit-changelog.md"}:
                continue
            target_files.append(path)
    non_llm = repo_root / "research" / "08-non-llm-model-inventories.md"
    if non_llm.is_file():
        target_files.append(non_llm)

    upcoming: list[ExpirationFinding] = []
    past_due: list[ExpirationFinding] = []
    seen_keys: set[tuple[str, str, str]] = set()

    for md_path in target_files:
        rel = md_path.relative_to(repo_root).as_posix()
        lines = md_path.read_text(encoding="utf-8").splitlines()
        in_table = False
        header_seen = False

        for line_num, raw_line in enumerate(lines, start=1):
            stripped = raw_line.strip()
            if not stripped.startswith("|"):
                in_table = False
                header_seen = False
                continue

            cells = [c.strip() for c in stripped.strip("|").split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in cells if c):
                in_table = True
                header_seen = True
                continue

            if not in_table and not header_seen:
                # Header row before separator
                continue

            model_slug = extract_model_slug(cells)
            for cell in cells:
                plain_cell = strip_markdown_emphasis(cell)
                cell_has_promo = bool(PROMO_KW_RE.search(plain_cell))
                cell_has_lifecycle = bool(LIFECYCLE_KW_RE.search(plain_cell))
                if not cell_has_promo and not cell_has_lifecycle:
                    continue

                for clause in split_clauses(plain_cell):
                    dates = extract_dates_from_clause(clause, today)
                    if not dates:
                        continue

                    has_lifecycle = bool(LIFECYCLE_KW_RE.search(clause))
                    has_promo = bool(PROMO_KW_RE.search(clause))

                    # Handle sibling price step-up clause inside the same promo cell (e.g. "thru Nov 30 ($4/$20/$0.20 Dec 1)").
                    is_price_stepup = cell_has_promo and "$" in clause and not has_lifecycle
                    if not has_lifecycle and not has_promo and not is_price_stepup:
                        continue

                    category = "promo" if (has_promo or is_price_stepup) and not has_lifecycle else "lifecycle"
                    for event_date in dates:
                        days_remaining = (event_date - today).days
                        dedup_key = (model_slug, category, event_date.isoformat())
                        if dedup_key in seen_keys:
                            continue

                        if 0 <= days_remaining <= window_days:
                            seen_keys.add(dedup_key)
                            upcoming.append(
                                ExpirationFinding(
                                    model_slug=model_slug,
                                    category=category,
                                    event_date=event_date.isoformat(),
                                    days_remaining=days_remaining,
                                    source_file=rel,
                                    line_number=line_num,
                                    clause=clause,
                                )
                            )
                        elif days_remaining < 0 and category == "lifecycle" and PAST_STATUS_RE.search(clause):
                            seen_keys.add(dedup_key)
                            past_due.append(
                                ExpirationFinding(
                                    model_slug=model_slug,
                                    category=category,
                                    event_date=event_date.isoformat(),
                                    days_remaining=days_remaining,
                                    source_file=rel,
                                    line_number=line_num,
                                    clause=clause,
                                )
                            )

    upcoming.sort(key=lambda item: (item.event_date, item.model_slug))
    past_due.sort(key=lambda item: (item.event_date, item.model_slug), reverse=True)
    return upcoming, past_due


def scan_seed_lifecycle_statuses(repo_root: Path) -> list[SeedLifecycleFinding]:
    findings: list[SeedLifecycleFinding] = []
    # Match model rows in seeds/02_seed_models_cohorts_aliases.sql where lifecycle_status != 'active'.
    row_re = re.compile(
        r"\(\s*\(SELECT id FROM providers[^)]+\)\s*,\s*\(SELECT id FROM modalities[^)]+\)\s*,\s*"
        r"'([^']+)'\s*,\s*'[^']+'\s*,\s*'[^']+'\s*,\s*(?:'[^']*'|NULL)\s*,\s*'(deprecated|shut_down)'",
        re.IGNORECASE,
    )
    for sql_file in sorted((repo_root / "seeds").glob("*.sql")):
        rel = sql_file.relative_to(repo_root).as_posix()
        for line_num, line in enumerate(sql_file.read_text(encoding="utf-8").splitlines(), start=1):
            match = row_re.search(line)
            if match:
                findings.append(
                    SeedLifecycleFinding(
                        source_file=rel,
                        line_number=line_num,
                        model_slug=match.group(1),
                        lifecycle_status=match.group(2).lower(),
                    )
                )
    return findings


def query_optional_database(
    database_url: str | None, window_days: int
) -> dict[str, Any]:
    info: dict[str, Any] = {
        "enabled": False,
        "snapshot_urls": [],
        "non_active_models": [],
        "expiring_prices": [],
        "error": None,
    }
    if not database_url:
        return info

    env = os.environ.copy()
    env["PGCONNECT_TIMEOUT"] = "5"
    sql = (
        "SELECT 'SNAPSHOT_URL|' || source_url FROM public.source_snapshots WHERE source_url IS NOT NULL;\n"
        "SELECT 'MODEL_STATUS|' || slug || '|' || lifecycle_status FROM public.models WHERE lifecycle_status <> 'active';\n"
        f"SELECT 'PRICE_EXPIRY|' || p.deployment_id::text || '|' || p.effective_to::date::text "
        "FROM public.model_deployment_prices p "
        "WHERE p.effective_to IS NOT NULL "
        f"AND p.effective_to::date <= (CURRENT_DATE + {int(window_days)});"
    )
    try:
        proc = subprocess.run(
            ["psql", "--dbname", database_url, "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1"],
            input=sql,
            text=True,
            capture_output=True,
            env=env,
            timeout=15,
            check=False,
        )
        if proc.returncode != 0:
            info["error"] = f"psql exited with {proc.returncode} during the catalog read"
            return info

        info["enabled"] = True
        for raw_line in proc.stdout.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            parts = line.split("|")
            tag = parts[0]
            if tag == "SNAPSHOT_URL" and len(parts) >= 2:
                info["snapshot_urls"].append(parts[1])
            elif tag == "MODEL_STATUS" and len(parts) >= 3:
                info["non_active_models"].append({"slug": parts[1], "lifecycle_status": parts[2]})
            elif tag == "PRICE_EXPIRY" and len(parts) >= 3:
                info["expiring_prices"].append({"deployment_id": parts[1], "effective_to": parts[2]})
    except FileNotFoundError:
        info["error"] = "psql binary not found; skipped optional DATABASE_URL checks"
    except subprocess.TimeoutExpired:
        info["error"] = "psql query timed out"
    except Exception as exc:  # noqa: BLE001
        info["error"] = str(exc)

    return info


def render_markdown(report: dict[str, Any]) -> str:
    summary = report["summary"]
    today = report["generated_for_date"]
    window_days = report["window_days"]
    lines: list[str] = [
        ISSUE_MARKER,
        f"## Bench 101 Data Freshness Report ({today})",
        "",
        f"- **Expiration Window**: next `{window_days}` days",
        f"- **Upcoming Deprecations / Expiring Promos**: `{summary['upcoming_expirations']}`",
        f"- **Tier 1 Seed URLs Checked**: `{summary['tier1_urls_total']}` "
        f"(Dead: `{summary['tier1_dead']}`, Redirect: `{summary['tier1_redirect']}`, Blocked: `{summary['tier1_blocked']}`)",
        f"- **Tier 2 Research URLs Checked**: `{summary['tier2_urls_total']}` "
        f"(Dead: `{summary['tier2_dead']}`, Redirect: `{summary['tier2_redirect']}`, Blocked: `{summary['tier2_blocked']}`)",
        f"- **Seed Non-Active Models**: `{summary['seed_non_active_models']}`",
    ]
    if report["database"]["enabled"]:
        lines.append(
            f"- **Live Database**: Non-active models: `{len(report['database']['non_active_models'])}`, "
            f"Expiring prices: `{len(report['database']['expiring_prices'])}`"
        )
    elif report["database"]["error"]:
        lines.append(f"- **Live Database**: Skipped (`{report['database']['error']}`)")

    lines.append("")

    upcoming = report["upcoming_expirations"]
    if upcoming:
        lines.extend(
            [
                f"### Upcoming Deprecations & Promo Expirations (<= {window_days} days)",
                "",
                "| Model | Category | Date | Days Left | Source | Clause |",
                "| :--- | :--- | :--- | ---: | :--- | :--- |",
            ]
        )
        for item in upcoming:
            clause_safe = item["clause"].replace("|", "\\|")
            lines.append(
                f"| `{item['model_slug']}` | {item['category']} | `{item['event_date']}` | "
                f"{item['days_remaining']} | `{item['source_file']}:{item['line_number']}` | {clause_safe} |"
            )
        lines.append("")

    if report["database"]["expiring_prices"] or report["database"]["non_active_models"]:
        lines.append("### Live Database Lifecycle & Price Expirations")
        lines.append("")
        for row in report["database"]["expiring_prices"]:
            lines.append(f"- Price expiration for deployment `{row['deployment_id']}` (`effective_to`: `{row['effective_to']}`)")
        for row in report["database"]["non_active_models"]:
            lines.append(f"- Non-active DB model: `{row['slug']}` (`{row['lifecycle_status']}`)")
        lines.append("")

    if report["seed_non_active_models"]:
        lines.append("### Seed Lifecycle Flags (`lifecycle_status <> 'active'`)")
        lines.append("")
        for item in report["seed_non_active_models"]:
            lines.append(
                f"- `{item['model_slug']}`: `{item['lifecycle_status']}` "
                f"(`{item['source_file']}:{item['line_number']}`)"
            )
        lines.append("")

    url_results: list[dict[str, Any]] = report["url_checks"]
    tier1_dead = [r for r in url_results if r["tier"] == "tier1" and r["status"] == "dead"]
    tier1_redirect = [r for r in url_results if r["tier"] == "tier1" and r["status"] == "redirect"]
    tier2_dead = [r for r in url_results if r["tier"] == "tier2" and r["status"] == "dead"]
    tier2_redirect = [r for r in url_results if r["tier"] == "tier2" and r["status"] == "redirect"]
    blocked = [r for r in url_results if r["status"] == "blocked"]

    if tier1_dead:
        lines.extend(["### Dead Links — Tier 1 (Seeds / Snapshots)", ""])
        for item in tier1_dead:
            lines.append(f"- {item['url']} — `{item['detail']}` (in {', '.join(item['sources'])})")
        lines.append("")

    if tier1_redirect:
        lines.extend(["### Redirected Links — Tier 1 (Seeds / Snapshots)", ""])
        for item in tier1_redirect:
            lines.append(
                f"- {item['url']} -> {item['final_url']} — `{item['detail']}` (in {', '.join(item['sources'])})"
            )
        lines.append("")

    if tier2_dead:
        lines.extend(["### Dead Links — Tier 2 (Research Docs)", ""])
        for item in tier2_dead:
            lines.append(f"- {item['url']} — `{item['detail']}` (in {', '.join(item['sources'])})")
        lines.append("")

    if tier2_redirect:
        lines.extend(
            [
                "<details>",
                f"<summary>Tier 2 Research URL Redirects ({len(tier2_redirect)})</summary>",
                "",
            ]
        )
        for item in tier2_redirect[:100]:
            lines.append(f"- {item['url']} -> {item['final_url']} ({', '.join(item['sources'])})")
        if len(tier2_redirect) > 100:
            lines.append(f"- ... and {len(tier2_redirect) - 100} more")
        lines.extend(["", "</details>", ""])

    if blocked:
        lines.extend(
            [
                "<details>",
                f"<summary>Blocked / Transient / Unverified URLs ({len(blocked)} — bot-guard 403/429/5xx/timeout)</summary>",
                "",
            ]
        )
        for item in blocked[:150]:
            lines.append(
                f"- [{item['tier']}] {item['url']} — `{item['detail']}` ({', '.join(item['sources'])})"
            )
        if len(blocked) > 150:
            lines.append(f"- ... and {len(blocked) - 150} more")
        lines.extend(["", "</details>", ""])

    past_due = report["past_due_lifecycle"]
    if past_due:
        lines.extend(
            [
                "<details>",
                f"<summary>Historical / Past-Due Lifecycle Entries in Research Docs ({len(past_due)})</summary>",
                "",
            ]
        )
        for item in past_due:
            lines.append(
                f"- `{item['model_slug']}` (`{item['event_date']}`): {item['clause']} "
                f"(`{item['source_file']}:{item['line_number']}`)"
            )
        lines.extend(["", "</details>", ""])

    return "\n".join(lines).rstrip() + "\n"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Bench 101 catalog freshness checker")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--window-days", type=int, default=14)
    parser.add_argument("--today", type=str, default=None, help="Override UTC date (YYYY-MM-DD) for testing")
    parser.add_argument("--skip-urls", action="store_true", help="Skip HTTP URL probing (offline mode)")
    parser.add_argument("--timeout", type=float, default=10.0, help="HTTP request timeout in seconds")
    parser.add_argument("--max-workers", type=int, default=12, help="Concurrent URL probe threads")
    parser.add_argument("--json-out", type=Path, default=None)
    parser.add_argument("--md-out", type=Path, default=None)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    today = (
        dt.date.fromisoformat(args.today)
        if args.today
        else dt.datetime.now(dt.timezone.utc).date()
    )
    repo_root = args.repo_root.resolve()

    seed_urls = collect_seed_urls(repo_root)
    research_urls = collect_research_urls(repo_root)
    db_info = query_optional_database(os.environ.get("DATABASE_URL"), args.window_days)

    for snap_url in db_info["snapshot_urls"]:
        cleaned = clean_url(snap_url)
        if is_checkable_url(cleaned):
            seed_urls.setdefault(cleaned, set()).add("db:source_snapshots")

    # Avoid probing the same URL twice; Tier 1 takes precedence over Tier 2.
    tier2_only_urls = {u: srcs for u, srcs in research_urls.items() if u not in seed_urls}

    url_results: list[UrlCheckResult] = []
    if not args.skip_urls:
        tasks: list[tuple[str, str, set[str]]] = [
            *((u, "tier1", srcs) for u, srcs in sorted(seed_urls.items())),
            *((u, "tier2", srcs) for u, srcs in sorted(tier2_only_urls.items())),
        ]
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.max_workers) as pool:
            futures = [
                pool.submit(probe_url, url, tier, srcs, args.timeout)
                for url, tier, srcs in tasks
            ]
            for fut in concurrent.futures.as_completed(futures):
                url_results.append(fut.result())
        url_results.sort(key=lambda r: (r.tier, r.url))

    upcoming, past_due = scan_markdown_expirations(repo_root, today, args.window_days)
    seed_non_active = scan_seed_lifecycle_statuses(repo_root)

    tier1_results = [r for r in url_results if r.tier == "tier1"]
    tier2_results = [r for r in url_results if r.tier == "tier2"]

    tier1_dead = sum(1 for r in tier1_results if r.status == "dead")
    tier1_redirect = sum(1 for r in tier1_results if r.status == "redirect")
    tier1_blocked = sum(1 for r in tier1_results if r.status == "blocked")
    tier2_dead = sum(1 for r in tier2_results if r.status == "dead")
    tier2_redirect = sum(1 for r in tier2_results if r.status == "redirect")
    tier2_blocked = sum(1 for r in tier2_results if r.status == "blocked")

    has_actionable_findings = any(
        [
            len(upcoming) > 0,
            len(db_info["expiring_prices"]) > 0,
            len(db_info["non_active_models"]) > 0,
            len(seed_non_active) > 0,
            tier1_dead > 0,
            tier1_redirect > 0,
            tier2_dead > 0,
        ]
    )

    report: dict[str, Any] = {
        "marker": ISSUE_MARKER,
        "generated_for_date": today.isoformat(),
        "window_days": args.window_days,
        "has_actionable_findings": has_actionable_findings,
        "summary": {
            "upcoming_expirations": len(upcoming),
            "past_due_lifecycle": len(past_due),
            "seed_non_active_models": len(seed_non_active),
            "tier1_urls_total": len(seed_urls),
            "tier1_dead": tier1_dead,
            "tier1_redirect": tier1_redirect,
            "tier1_blocked": tier1_blocked,
            "tier2_urls_total": len(tier2_only_urls),
            "tier2_dead": tier2_dead,
            "tier2_redirect": tier2_redirect,
            "tier2_blocked": tier2_blocked,
        },
        "upcoming_expirations": [asdict(item) for item in upcoming],
        "past_due_lifecycle": [asdict(item) for item in past_due],
        "seed_non_active_models": [asdict(item) for item in seed_non_active],
        "database": db_info,
        "url_checks": [asdict(item) for item in url_results],
    }

    markdown = render_markdown(report)

    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    if args.md_out:
        args.md_out.parent.mkdir(parents=True, exist_ok=True)
        args.md_out.write_text(markdown, encoding="utf-8")
    else:
        sys.stdout.write(markdown)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
