## Why

Bench 101 needs to release model serving, recommendation logic, and evidence jobs independently while adding Skills and Coding without growing the critical path.

## What Changes

- Introduce Web, Catalog, and Recommendations runtime profiles and a Python job image.
- Add authenticated v1 serving contracts and retain the existing public URLs.
- Add bounded catalog search and a single judge call with evidence-checked ordering.

## Capabilities

- `service-boundaries` defines runtime authority and serving behavior.

## Impact

This change stages the split behind runtime configuration. The existing combined process remains available for local development and rollback. Performance gates remain in `performance-first-architecture`.
