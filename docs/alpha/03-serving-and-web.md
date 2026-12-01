# P3 · Serving and Web components

| ID | Owner | State | Needs | Work and close evidence |
| --- | --- | --- | --- | --- |
| A07.1 | Web + Catalog | Ready | — | Separate catalog query, profile and UI composition modules. Add bounded name/approved-alias search and indexed query-plan evidence. Integrate the new cursor when A05.2 is available. |
| A07.2 | Web | Ready | — | Split Compare into form, picker, shortlist, status and result disclosures. Test aborted/late search, retained selections, loading, empty and retry states. |
| A07.3 | Web + Catalog | Waiting | A01.2 | Keep evidence tables server-rendered. Fetch a bounded chart payload and load ECharts on expansion. Prove no initial chart request or runtime chunk. |
| A07.4 | Web + QA | Waiting | A05.2, A07.1, A07.2, A07.3 | Verify keyboard/focus, mobile, cursor restart, stale profile and nonce CSP. Measure compressed route JS against 150 KiB. |
| A08.1 | Serving | Waiting | A01.2 | Split request orchestration from task/eligibility/ranking policy. Replace unchecked response casts with validation. Test response bounds and service authorization. |
| A08.2 | Recommendations | Waiting | A01.2 | Assemble complete comparable cohorts before bounding the packet. Test exact releases, incompatible conditions, missing evidence, accepted ties and rejected judge claims. |
| A08.3 | Recommendations + Web | Waiting | A01.2 | Propagate request ID/deadline. Distinguish timeout fallback, clarification, unsupported constraints, insufficient evidence and outage. Test at most one judge call and no prompt logs. |
| A08.4 | QA | Waiting | A02.2, A05.1, A08.1, A08.2, A08.3 | Verify grounded results against staged candidates and publication. Disable task coverage that lacks acceptable evidence. |
| L01 | Libraries | Optional | — | Validate independently published Skills/Coding previews and hide empty sections. Typed ingestion and full library coverage follow alpha. |
