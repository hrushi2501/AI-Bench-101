# Bench 101 master tracker

**Release state: Pre-alpha, checked 2026-12-10.** GitHub shows [the candidate branch](https://github.com/hrushi2501/AI-Bench-101/compare/main...feat/system-one-v1-candidate) at `c585204`, one commit ahead of `main` at `ce2fefb`. Repository search returned no pull requests, and the candidate SHA had no push or pull-request workflow runs. Staging and production evidence is still outstanding.

## Next work

1. **A10.1 · Make the candidate merge-ready.** Fix the Ruff and strict Pyright errors, open a PR, and obtain a green exact-revision CI run plus the matching Chromium results.
2. **A09.1 · Confirm and provision the Bench hosting team.** Configure isolated staging projects, GitHub environments, data and credentials in parallel with CI.
3. **A02.2 and A03.1 · Freeze the staging evidence and labels.** Reconcile the System One and BFCL candidates to the exact registry and protocols. Qualify or defer the long-running reliability claim. Independently review the held-out labels and remaining identity or protocol gaps.
4. **A06.2 → A11.1 → A03.2/A12.1 and A13.1/A14.1 → A15.1.** Apply reviewed staging SQL, publish an approved snapshot, verify replay and cutover, bind held-out cases to its citations, then run quality and load gates before promotion.

## Alpha scope

- Ship model search, profiles with citations, and prompt-to-shortlist recommendations. Start with the approved pilot cohort and enable **tool calling**, **System One decision accuracy**, and **long-running agent reliability** individually as they pass their evidence and evaluation gates.
- Return up to three supported picks, cutoff-tie honorable mentions, or a clear fallback, clarification, or insufficient-evidence result. Keep unverified constraints and missing measurements visible as unknown.
- Start with a small audience. Treat Skills and AI Coding as optional previews with independently reviewed publications. Keep a preview out of primary navigation when it has no useful published entries.
- Retain Web, Catalog, and Recommendations as three runtime profiles built from one codebase. Run Evidence Pipeline separately. Postgres is the publication authority, Redis serves cache and quota, and raw archives are optional.

## How to use this tracker

Update the relevant row here. **Ready** means work can start, **In progress** means a handoff is underway, **Verify** means implementation exists and acceptance evidence is outstanding, **Waiting** means a listed dependency is open, and **Blocked** identifies an external dependency. Mark **Done** with the relevant revision, test result, workflow run or deployment artifact. Optional work runs independently. Phase pages and OpenSpec task files route back here. OpenSpec specs remain the behavior requirements.

## P1 · Scope, contracts and research intake

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A01.1 | Product | Ready | — | Freeze per-task launch scope, audience and routes. Require explicit outcomes for evidence gaps and empty previews. |
| A01.2 | Serving | Verify | — | [Service boundary regressions](tests/unit/service-boundaries.test.ts) and [evidence contract](src/lib/server/services/evidence-contract.ts) cover current callers. Finish response validation and verify older and newer deployed revisions interoperate. |
| A02.1 | Research | Verify | — | A [reviewed System One sample](research/inbox/next-release-candidate/REPORT.md) and earlier BFCL/agent handoffs exist. Freeze the candidate input hashes, release and protocol IDs, rights and attribution, and explicit holds. |
| A02.2 | Data | Verify | A02.1 | The [System One v1 importer](ingest/ingest_v1.py) and [disposable-DB review](research/inbox/release-candidate-review/FINAL_REVIEW.md) cover scoped decision evidence. Confirm staged counts, IDs and two comparable active releases per enabled task. Separate Arena preference, repeat consistency and direct recovery evidence. |
| A03.1 | Research + QA | Verify | A01.1 | The review draft contains 30 cases (22 ranked, eight abstention). The earlier QA shard describes 36 cases, and the System One rehearsal bound five cases across two disposable publications. Reconcile the inputs into one reviewed suite before counting accepted cases. Independently review labels, resolve or defer identity/protocol gaps, and freeze at least 20 ranked and five abstention cases before tuning. |
| A03.2 | QA | Verify | A03.1, A11.1 | [Binding](scripts/quality/bind-held-out.mjs) was rehearsed on two disposable publications. Export staging evidence bindings and verify the complete reviewed suite against that publication before scoring. |

## P2 · Publication, intake and Catalog

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A04.1 | Data | Verify | — | [Forward migration](migrations/20261201_catalog_publications.sql) and [SQL regression suite](tests/db/test_catalog_publication.sql) cover model, alias and result capture on PGlite. Review the migration, verify native CI and compare staged pilot counts and IDs. |
| A04.2 | Data | Verify | A04.1 | The migration defines an execution-only publisher group. PGlite verifies capture and denies direct writes, rollback and withdrawal. Provision the staging login and verify hosted role and anonymous API isolation. |
| A04.3 | Data | Verify | A04.1, A04.2 | Atomic activation, replay identity and generation comparison are implemented. Obtain native CI evidence for concurrent writers, failed writes, retries and immutable history. |
| A04.4 | Data | Verify | A04.3 | Withdrawal and rollback are implemented. The [split rehearsal](tests/integration/split-services.test.mjs) checks warm cache, stale cursors and revoked citations. Verify current native CI and hosted rollback, including legacy reader visibility. |
| A05.1 | Catalog | Verify | A04.1 | Snapshot mode pins summary, list, detail, charts and recommendation evidence to PostgreSQL. Unit regressions cover pointer and cache key changes. Run exact-revision split CI and verify Redis and pointer failures on staging. |
| A05.2 | Catalog | Verify | A05.1 | Snapshot list mode uses signed keysets bound to publication, generation and filters. Unit and SQL tests cover tampering, stale generation and alias search. Run split-browser pagination through a staging publication change. |
| A05.3 | Catalog + QA | Verify | A04.4, A05.1 | Snapshot list cache keys bind the PostgreSQL release and generation. Web emits no-store and the Catalog cache state. Staging load measures Redis hits and uncached searches. Rehearse warm-cache withdrawal and rollback. |
| A06.1 | Pipeline | Verify | — | [CI](.github/workflows/ci.yml) builds the image and runs it with no network and a read-only filesystem. The direct pilot validation passed. Capture the CI image-build and run result since the local Docker daemon is unavailable. |
| A06.2 | Pipeline | Verify | A02.2, A04.4, A06.1 | The scheduled staging adapter accepts an explicit batch and alias approval, logs its canonical key and release ID, and reuses the release on replay. Provision the login and run the workflow twice with one reviewed staging approval. |

## P3 · Serving and Web components

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A07.1 | Web + Catalog | In progress | A05.2 | Bounded name, slug and approved-alias search and signed cursors are implemented. Finish module separation and measure query plans against representative published data. |
| A07.2 | Web | Ready | — | The existing form already debounces and cancels picker searches. Split it into form, picker, shortlist, status and result disclosures. Verify late responses, retained selections, loading, empty and retry states. |
| A07.3 | Web + Catalog | In progress | A01.2 | ECharts runtime loads on expansion. Move chart data off the initial profile payload, keep evidence tables server-rendered and prove no initial chart request or runtime chunk. |
| A07.4 | Web + QA | Waiting | A05.2, A07.1, A07.2, A07.3 | Verify keyboard/focus, mobile, cursor restart, stale profile and nonce CSP. Measure compressed route JS against 150 KiB. The homepage streams catalog counts separately from its Compare link. Verify the prompt-first shell and record device, throttle, region, fixture size and request mix. |
| A08.1 | Serving | Waiting | A01.2 | Split request orchestration from task/eligibility/ranking policy. Replace unchecked response casts with validation. Test response bounds and service authorization. |
| A08.2 | Recommendations | Verify | A01.2, A02.2 | System One implements four separate scopes. Verify complete comparable cohorts before bounding packets, exact release identity, metric direction, missing evidence, ties and judge rejection. |
| A08.3 | Recommendations + Web | In progress | A01.2 | One-call judging and fallback exist. Verify timeout, clarification, unsupported constraints, insufficient evidence and outage states. Propagate request ID/deadline and verify prompt text stays out of logs. |
| A08.4 | QA | Waiting | A02.2, A05.1, A08.1, A08.2, A08.3 | Verify grounded results against staged candidates and publication. Disable task coverage that lacks acceptable evidence. |
| L01 | Libraries | Optional | — | Skills has an empty editorial snapshot and Coding has one guide. Three research candidates await editorial review. Finish approved typed projections, staged browse/detail and empty-preview hiding. Full ingestion and coverage follow alpha. |

## P4 · Infrastructure, staging and release

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A09.1 | Release | Blocked | Hosting team confirmation | Provision separate staging and production projects, databases, credentials and regional placement. Configure GitHub required checks, verify the rollback target and disable bypass promotion. |
| A10.1 | QA | Ready | — | Fix Ruff I001 in the coverage engine and v1 importer tests and five Pyright private-use diagnostics in the v1 importer and its tests. Link exact GitHub CI evidence for OpenSpec (CLI pinned in CI), image build and isolated run, native Postgres, split HTTP and Chromium. Repeat for the final candidate. |
| A11.1 | Release | Waiting | A05.3, A06.2, A09.1, A10.1 | Produce the split candidate and same-revision judge-disabled baseline. Verify hosted reader isolation, mixed-version calls, degraded recovery, withdrawal and rollback. |
| A12.1 | QA + Research | Waiting | A03.2, A08.4 | Run held-out quality. Require ≥90% acceptable ranked cases, no baseline regression, zero eligibility violations and report abstention/fallback. |
| A13.1 | QA + Release | Waiting | A07.4, A11.1 | Record catalog p95 ≤150 ms on Redis hits and ≤400 ms for uncached searches at 20 RPS for five minutes each, <1% unexpected errors and recommendation p95 ≤5 s. Record cache rate, DB time, judge fallback, cold/warm timing and mobile lab setup. |
| A14.1 | Operations | Waiting | A09.1, A11.1 | Verify operator visibility into errors, latency, cache, judge fallbacks, quota and publication/job health. Exercise alert, spend, withdrawal and rollback ownership. Record mobile field metrics when sample size is sufficient. |
| A15.1 | Product + Release | Waiting | A12.1, A13.1, A14.1 | Sign go/no-go only when every release-critical gate is closed. Promote exact verified revision, smoke production and record publication and rollback IDs. Map acceptance evidence to OpenSpec scenarios, sync verified behavior and archive changes. |

## Evidence and release record

- **Current local check (2026-12-10):** TypeScript, ESLint, 78 Vitest tests (one database trace skipped), seven quality/release tests, and Drizzle parity (33 tables and two views) passed. Python had 17 passes and three database-gated skips. Pilot validation accepted 22 fixture results and 17 summaries. The CI-configured Ruff command reported two I001 errors and strict Pyright reported five private-use errors. Native SQL, split HTTP, Chromium and Docker image checks still need exact-candidate results. The earlier [disposable PostgreSQL review](research/inbox/release-candidate-review/FINAL_REVIEW.md) concerns an earlier candidate revision.
- **Hosted evidence:** CI, publisher replay, staging load, hosted withdrawal/rollback and production promotion still need run IDs. For mobile, track p75 LCP ≤2.5 s, INP ≤200 ms and CLS ≤0.1 with sufficient field samples.

For each candidate record the **revision**, **staging run and publication**, **quality artifact**, **production deployment and publication**, **rollback deployment**, **approver**, and **decision**. Attach artifacts to the corresponding gate rows. Keep the candidate in staging while any release-critical gate remains open.

| Candidate revision | Staging run and publication | Quality artifact | Production deployment and publication | Rollback deployment | Approver | Decision or blocker |
| --- | --- | --- | --- | --- | --- | --- |
| `c585204` | — | — | — | — | — | Awaiting a PR, green CI and staging provisioning |


## Research handoff and expansion

| ID | State | Next decision |
| --- | --- | --- |
| R01 | Verify | Use the [candidate review](research/inbox/next-release-candidate/REPORT.md) and [held-out review queue](research/inbox/held-out-eval-draft/second-reviewer-queue.md) for A02/A03. Keep OSWorld scoreboard pending rights and separate deprecated MCPMark v1 from MCPMark Verified. |
| R02 | Waiting | Reconcile MTEB, TabArena and GIFT-Eval identities and protocols, and resolve retrieval dates used as evaluation dates in the MTEB and GIFT-Eval samples. The [rehearsal](research/inbox/candidate-import-rehearsal/README.md) validated inputs but did not establish import or recommendation support. |
| R03 | Parallel | Continue text/coding, vision, generation, audio, specialist, Skills and harness evidence via the [research plan](RESEARCH_PLAN.md) and [source register](research/06-research-tracker.md). Freeze approved artifacts and explicit gaps before ingestion. |

Research source records and raw handoffs remain in the agent-owned workspace. This table records engineering decisions and dependencies.

## References

[Release runbook](scripts/release/README.md) · [Service boundaries](openspec/changes/microservice-architecture/specs/service-boundaries/spec.md) · [Serving performance](openspec/changes/performance-first-architecture/specs/serving-performance/spec.md) · [Release quality](openspec/changes/release-quality-gates/specs/release-quality/spec.md)
