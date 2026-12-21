## ADDED Requirements

### Requirement: The initial UI is usable before secondary data loads
The homepage SHALL present the task form and catalog navigation independently of optional counts and charts.

#### Scenario: Slow catalog
- **WHEN** the catalog summary is slow or unavailable
- **THEN** the task input and navigation are available and the secondary section reports its own state

#### Scenario: Mobile vitals and payload
- **WHEN** enough real-user mobile samples exist
- **THEN** the targets at p75 are LCP ≤ 2.5 s, INP ≤ 200 ms, and CLS ≤ 0.1
- **AND** production preview reports compressed first-load JavaScript by route and keeps the homepage within a proposed 150 KiB budget including shared chunks
- **AND** chart code is absent from the initial page requests

### Requirement: Catalog requests remain bounded
Public list and search SHALL use bounded projections, keyset pagination, and publication-aware caching.

#### Scenario: Staging load test
- **WHEN** warm staging receives 20 public catalog requests per second for five minutes using a seeded dataset representative of projected catalog size
- **THEN** the proposed server-side p95 targets are ≤ 150 ms on a cache hit and ≤ 400 ms on a cache miss, with fewer than 1% unexpected errors
- **AND** the report includes separate cold-start measurements and database pool saturation

#### Scenario: Publication changes
- **WHEN** a reviewed evidence batch is published
- **THEN** new reads use the new publication and withdrawn evidence cannot be served from an older shared cache past the invalidation window verified in staging

### Requirement: Recommendation work has a bounded deadline
A recommendation SHALL perform at most one judge call and validate claims against eligible evidence.

#### Scenario: Judge timeout
- **WHEN** the judge exceeds four seconds
- **THEN** the request returns a labeled evidence ordering when the task is known, or asks the user to select a task
- **AND** the proposed end-to-end staging target is p95 ≤ 5 s from submit to usable result, measured separately from fallback rate

#### Scenario: Evidence and quality checks
- **WHEN** the judge returns a result
- **THEN** every recommended model comes from the selected shortlist, satisfies verified hard constraints, and cites eligible evidence
- **AND** held-out evaluation meets the existing 90% acceptable top-three target without regressing against the benchmark baseline
