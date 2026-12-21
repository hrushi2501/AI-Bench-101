# Bench 101 — Master Research Plan V2 & Workspace Index

Use the [alpha tracker](ALPHA_TRACKER.md#research-handoff-and-expansion) for release handoffs and the [benchmark audit tracker](research/06-research-tracker.md) for source-specific status.

Run the [research agent program](research/agent-program/README.md) for phased discovery, extraction, review, and alpha handoff.

This workspace organizes the structured data research, metric registry, benchmark auditing rules, skills/MCP/harness discovery plan, and upgradable database architecture for **Bench 101**.

> **Core Promise:** Not *"here are a lot of AI scores,"* but *"here is what this model (or skill) is good for, how sure we are, and where it may fail."*

---

## 1. Research Dependency Order

1. **Task & Metric Taxonomy** (`01-modality-and-task-taxonomy.md`, `01b-metric-registry.md`)
2. **Benchmark Discovery** (`02-benchmark-registry-by-modality.md`) + **Model & Alias Discovery**
3. **Collect Verified Evaluation Results** (`04-data-sources-and-ingestion-map.md`)
4. **Benchmark Selection Algorithm** (`00-methodology-and-rubric.md` — 6-factor scoring + redundancy penalty)
5. **Model Strengths, Trade-Offs & Limitations** (`task_fit_summaries`)
6. **Directory, Comparison Tools & Charts** (Next.js App Router + TanStack + ECharts/uPlot)

---

## 2. Folder Structure

- **[`research/00-methodology-and-rubric.md`](research/00-methodology-and-rubric.md)** — Provenance tiers, defined-population coverage rules, and the **6-factor benchmark ranking algorithm** (target: 1–3 representative benchmarks per task).
- **[`research/01-modality-and-task-taxonomy.md`](research/01-modality-and-task-taxonomy.md)** — Canonical **12 categories** (LLMs, Coding, Decision, Agents, Image Gen, Video Gen, Vision/Multimodal, Audio, Embeddings/Rerankers, Predictive Models, Skills, Harnesses) and concrete user tasks.
- **[`research/01b-metric-registry.md`](research/01b-metric-registry.md)** — **Phase 1 Deliverable:** Canonical metric definitions, units, directions, and applicability rules across all 12 categories.
- **[`research/02-benchmark-registry-by-modality.md`](research/02-benchmark-registry-by-modality.md)** — Benchmark registry including Terminal-Bench, SWE-bench Pro V2, Video-MME / Video-MME-v2, and condition-tracking notes.
- **[`research/03-skills-and-harnesses-research.md`](research/03-skills-and-harnesses-research.md)** — Distinct research models for **model capabilities**, **installable skills**, **MCP integrations**, and **harnesses**.
- **[`research/04-data-sources-and-ingestion-map.md`](research/04-data-sources-and-ingestion-map.md)** — Machine-readable sources, alias deduplication, and Python (Pyright + Ruff) + MongoDB/Postgres ingestion contracts.
- **[`research/05-upgradable-db-schema.sql`](research/05-upgradable-db-schema.sql)** — Upgradable Supabase Postgres DDL with `benchmark_versions`, `model_deployments`, `model_aliases`, `mcp_integrations`, `model_capabilities`, and `metrics`.
- **[`research/06-research-tracker.md`](research/06-research-tracker.md)** — Pre-seeded audit tracker for scoring and prioritizing every candidate benchmark.

---

## 3. Complete Execution Roadmap (Phases 0–10)

| Phase | Deliverable | Status |
| :--- | :--- | :--- |
| **0** | Finalize taxonomy and research methodology | Done (`00`, `01`) |
| **1** | **Metric registry with definitions, units, and applicability** | Seeded and used in ingestion. Expand alongside accepted sources. |
| **2** | Comprehensive benchmark registry and primary sources | Seeded (`02`, `06`) |
| **3** | Model families, releases, deployments/endpoints, and aliases | Pilot and System One identities are seeded. Broader release and deployment mappings remain in review. |
| **4** | Verified benchmark results and ingestion contracts | Pilot adapter and scoped System One v1 importer are implemented. Freeze staging inputs and review evidence eligibility. |
| **5** | Automated benchmark selection (6-factor + redundancy penalty) | Coverage engine exists. Broad benchmark selection and approval are ongoing. |
| **6** | Complete model profiles, deployment pricing, and performance | Model profiles display evidence where available. Broader verified pricing and performance coverage remains open. |
| **7** | Skills, MCP integrations, capabilities, and harness directory | Skills and Coding previews exist. Editorial review and broader coverage remain open. |
| **8** | Extensible database and Python ingestion pipeline | Reviewed schema, publication migration and ingestion jobs exist. Hosted setup and replay are pending. |
| **9** | Next.js website, task comparison and charts | Catalog, profiles, task recommendations and expandable ECharts exist. Staging quality and performance are pending. |
| **10** | Continuous research and model updates | Research handoffs and scheduled workflows exist. The hosted refresh and publication cycle still needs verification. |

## Parallel delivery

See [Parallel research and engineering](research/10-parallel-development.md) for the active research handoff and implementation sequence.
