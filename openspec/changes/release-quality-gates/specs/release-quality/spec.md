## ADDED Requirements

### Requirement: EVD-01 and REC-01 enforce evidence eligibility

The release suite SHALL exercise publication and redistribution checks in SQL and SHALL verify that recommendations use the selected shortlist and comparable evidence.

#### Scenario: Evidence fails an eligibility check

- **WHEN** a candidate comparison includes restricted, incompatible, or missing evidence
- **THEN** that evidence cannot qualify a model for recommendation

### Requirement: PUB-01 preserves ingestion consistency

The database suite SHALL run duplicate replay and injected failure tests using a disposable database.

#### Scenario: Ingestion fails after writing

- **WHEN** the pilot ingestion transaction fails after writing an observation
- **THEN** the stored state matches the state before the failed transaction

### Requirement: SVC-01 and UX-01 verify split operation

The quality gate SHALL require live loopback integration against the three service profiles and SHALL run browser smoke tests for the public flows.

#### Scenario: The judge times out

- **WHEN** the recommendation service has comparable evidence for a selected task
- **THEN** the public response identifies the benchmark fallback

### Requirement: QUAL-01 and PERF-01 bind evidence to a staging candidate

Production promotion SHALL require passing verification bound to the same reviewed source revision, staging run, and Web candidate.

#### Scenario: A required check or artifact is missing

- **WHEN** the promotion request references missing, failed, or different-candidate verification
- **THEN** it fails before production credentials are used
