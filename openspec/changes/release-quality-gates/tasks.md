## Correctness and integration

- [x] Add eligibility, ranking, ingestion replay, split HTTP, and browser regressions.
- [x] Wire the aggregate quality gate and scheduled targeted mutation checks.
- [x] Add held-out scoring and staging load runners.
- [x] Add System One scoped recommendation support (`overall`, `english`, `french`, `arabic`), `scope` forwarding in `collect-recommendations.mjs`, and 5 System One held-out cases (`35` total: `26` rank, `9` abstention) verified against disposable-Postgres candidate publication.
- [ ] Observe the full CI gate on GitHub, including disposable Postgres, split HTTP, and Chromium.
- [ ] Implement atomic database publications and verify warm-cache withdrawal against the published state.

## Staging and promotion

- [ ] Configure GitHub environments, required checks, Vercel projects, and scoped credentials.
- [ ] Supply reviewed held-out cases, the matching deterministic baseline deployment, and a representative staging catalog.
- [ ] Run staging quality on a trusted candidate and verify production promotion and rollback.
- [ ] Record cold-start and mobile field metrics once sufficient samples exist.
