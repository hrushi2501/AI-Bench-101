# Bench 101 alpha release tracker

**Release state: Pre-alpha.** The pilot, split-service code, and CI/CD workflows exist. Hosted release gates still need evidence. This tracker owns scope and release decisions. OpenSpec owns behavior, and the research tracker owns the source backlog.

## Alpha scope

- Ship model search, profiles with citations, and prompt-to-shortlist recommendations. Start with the approved pilot cohort and enable **tool calling** and **long-running agent reliability** individually as they pass their evidence and evaluation gates.
- Return up to three supported picks, cutoff-tie honorable mentions, or a clear fallback, clarification, or insufficient-evidence result. Keep unverified constraints and missing measurements visible as unknown.
- Start with a small audience. Treat Skills and AI Coding as optional previews with independently reviewed publications. Keep a preview out of primary navigation when it has no useful published entries.
- Retain Web, Catalog, and Recommendations as three runtime profiles built from one codebase. Run Evidence Pipeline separately. Postgres is the publication authority, Redis serves cache and quota, and raw archives are optional.

## Agent handoff

Open the phase page for your assignment. Take one **Ready** row with a clear scope. Read the relevant OpenSpec and source files, implement, and run its close check. Change only that row with **Done** plus a PR, test report, or hosted-run link, or **Blocked** plus the exact dependency and next action. Use **Verify** when implementation exists and the acceptance run remains. **Waiting** means dependencies are open. Optional rows can run in parallel and do not block alpha.

The phase rows own task status. This page owns release scope and the candidate decision. Keep implementation details in OpenSpec and evidence in existing test and release artifacts. Avoid per-agent journals and mirrored status lists. Research stays in its own workspace.

## Nested tracker

| Phase | Component lanes | Gate IDs |
| --- | --- | --- |
| [P1 · Scope, contracts and intake](docs/alpha/01-contracts-and-inputs.md) | Product, wire contracts, approved pilot, held-out data | A01–A03 |
| [P2 · Publication and Catalog](docs/alpha/02-publication-and-catalog.md) | Schema, role isolation, activation, withdrawal, cursors, cache, ingestion job | A04–A06 |
| [P3 · Serving and Web](docs/alpha/03-serving-and-web.md) | Search, Compare, charts, ranking, judge, accessible UI and library previews | A07–A08, L01 |
| [P4 · Staging and release](docs/alpha/04-staging-and-release.md) | Infrastructure, CI, split staging, evaluation, load, operations and promotion | A09–A15 |

Start with **A04.1** for data engineering, **A01.2** for serving, **A07.2** for Web, and **A09.1** for release engineering. Each can start with fixtures while research continues.

## Critical path

Start infrastructure provisioning (A09) alongside pilot approval (A02), using the proposed scope while A01 is confirmed. The main dependency chain is **approved evidence → atomic publish → cache and cursor safety → split staging → quality and load results → promotion**. Draft evaluation cases during publication work and bind their citation IDs after staging data is available.

## Parallel delivery and scope cuts

| Lane | Can start now | After alpha |
| --- | --- | --- |
| Research | Audit rights and provenance, fill pilot cohort gaps, and draft held-out cases. | Broader modalities, pricing and latency comparisons, and additional source adapters. |
| Data and serving | Build atomic publication while infrastructure is provisioned. | Scheduled collection, dedicated search infrastructure, and additional service extraction. |
| Web and QA | Test comparison using fixtures, inspect chart payload, and exercise mobile and degraded states. | New recommendation domains and wider discovery features. |
| Libraries | Validate staged previews and keep editorial publications separately updatable. | Full Skills and Coding coverage, typed database projections, deeper compatibility, and any execution capability. |

Extract a module when it needs independent scaling, credentials, failure isolation, or release cadence. Require versioned contracts, mixed-version tests, and a rollback path at each new service boundary.

## Evidence and release record

- **Implemented:** split profiles, scoped internal APIs, name/slug search, single-call judging, library previews, pilot validator, CI/CD gates, and staging quality tooling.
- **Prior local evidence:** 63 Vitest, five quality/provenance, and 13 Python tests passed alongside three SQL suites on PGlite, three mutation checks, lint, type checking, and a Webpack build. Native replay and listener-based suites were blocked locally. Use A10 for candidate evidence.
- **Hosted evidence:** no staging or production pass is recorded in the checked plans. Track mobile field targets at p75 once sample size is sufficient (LCP ≤2.5 s, INP ≤200 ms, CLS ≤0.1). Alpha requires lab evidence and a field-monitoring owner.

For each candidate record the **revision**, **staging run and publication**, **quality artifact**, **production deployment and publication**, **rollback deployment**, **approver**, and **decision**. Attach artifacts to the corresponding gate rows. Keep the candidate in staging while any release-critical gate remains open.

| Candidate revision | Staging run and publication | Quality artifact | Production deployment and publication | Rollback deployment | Approver | Decision or blocker |
| --- | --- | --- | --- | --- | --- | --- |
| Pending | — | — | — | — | — | Awaiting release gates |

## Source plans

- [Research plan](RESEARCH_PLAN.md) · [Source tracker](research/06-research-tracker.md) · [Research handoff](research/10-parallel-development.md)
- [Microservice cutover](openspec/changes/microservice-architecture/tasks.md) · [Serving performance](openspec/changes/performance-first-architecture/tasks.md)
- [Release quality and traceability](openspec/changes/release-quality-gates/design.md) · [Release runbook](scripts/release/README.md)
- [Skills](openspec/changes/skills-library/tasks.md) · [AI Coding](openspec/changes/coding-library/tasks.md)
