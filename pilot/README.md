# Bench 101 data pilot

The public fixture contains only Arena Agent Capability and BFCL v4 observations marked for redistribution. LiveBench 2.0 scores remain in the private pilot input. The [coverage report](coverage_report.md) records the cohort and rights decisions.

From the repository root, run `python ingest/ingest_pilot.py --validate-only` to validate the snapshots and summaries without credentials. The publisher uses separate write and reader connections. Set `MONGODB_URI` to enable optional raw archiving.
