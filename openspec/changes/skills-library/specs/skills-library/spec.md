## ADDED Requirements

### Requirement: Display published skills resources

The system SHALL display only entries in the active validated skills publication.

#### Scenario: A published entry is opened

- **WHEN** the visitor opens the entry URL
- **THEN** the library shows its version, summary, and upstream reference

#### Scenario: A missing entry is requested

- **WHEN** the entry is absent from the publication
- **THEN** the library returns a not-found page
