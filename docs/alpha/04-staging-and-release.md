# P4 · Infrastructure, staging and release

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A09.1 | Release | Ready | — | Provision isolated projects/credentials, regional placement and GitHub required checks. Verify exact rollback target and disable bypass deployment. |
| A10.1 | QA | Ready | — | Run and link the GitHub gate for current changes. Surface native PostgreSQL, split-process and Playwright failures, and pin/validate OpenSpec changes. Repeat for the final candidate. |
| A11.1 | Release | Waiting | A05.3, A06.2, A09.1, A10.1 | Produce the split candidate and same-revision judge-disabled baseline. Verify hosted reader isolation, mixed-version calls, degraded recovery, withdrawal and rollback. |
| A12.1 | QA + Research | Waiting | A03.2, A08.4 | Run held-out quality. Require ≥90% acceptable ranked cases, no baseline regression, zero eligibility violations and report abstention/fallback. |
| A13.1 | QA + Release | Waiting | A07.4, A11.1 | Record catalog p95 ≤150 ms hit and ≤400 ms miss at 20 RPS for five minutes each, <1% unexpected errors and recommendation p95 ≤5 s. Include cold, warm and mobile lab measurements. |
| A14.1 | Operations | Waiting | A09.1, A11.1 | Verify operator visibility into errors, latency, cache, judge fallbacks, quota and publication/job health. Exercise alert, spend, withdrawal and rollback ownership. |
| A15.1 | Product + Release | Waiting | A12.1, A13.1, A14.1 | Sign go/no-go only when every release-critical gate is closed. Promote exact verified revision, smoke production and record publication and rollback IDs. |

Use the [release runbook](../../scripts/release/README.md) and [release quality design](../../openspec/changes/release-quality-gates/design.md).
