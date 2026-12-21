# Performance-first Bench 101 architecture

## Why

Bench 101 should feel like a fast search and decision tool. Users need to find models, compare a shortlist, and inspect evidence without waiting for unrelated catalog queries, charts, or multiple AI calls.

## What changes

- Establish measurable serving, browser, and recommendation budgets.
- Separate the public serving path from ingestion and reviewed publication.
- Build a prompt-first page from accessible components with small client boundaries.
- Test the browser, database, and judge paths independently and together on staging.

## Scope

The existing Next.js, Python, and Postgres codebase is the starting point. Research continues in parallel through the existing handoff. Performance targets in this proposal require a measured baseline before any improvement claim.
