## Why

Bench 101 needs reproducible evidence that eligible data survives ingestion and recommendation, and that each split deployment passes staging before production promotion.

## What Changes

- Aggregate required PR jobs into one stable quality gate.
- Add deterministic correctness, replay, split-process, and browser suites.
- Bind staging verification and promotion to the exact tested release.
- Measure held-out quality against a deterministic baseline and test staging latency budgets.

## Capabilities

- `release-quality` defines the required checks, release provenance, and acceptance evidence.
