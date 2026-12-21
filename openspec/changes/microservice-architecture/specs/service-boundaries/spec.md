## ADDED Requirements

### Requirement: Isolate serving credentials

The system SHALL authorize internal operations for the calling service and confine the serving database role to Catalog in split mode.

#### Scenario: Web requests recommendation evidence directly

- **WHEN** Catalog receives an evidence request with the Web credential
- **THEN** Catalog denies the request

### Requirement: Bound judge work per recommendation

The system SHALL make at most one synchronous judge request per comparison.

#### Scenario: The judge fails for a manually chosen task

- **WHEN** comparable evidence exists and the judge response is unavailable
- **THEN** Recommendations returns a labeled benchmark ordering
