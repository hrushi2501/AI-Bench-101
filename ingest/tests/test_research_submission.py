from __future__ import annotations

import pytest
from pydantic import ValidationError

from ingest.research_submission import ResearchSubmission


def test_artifact_approval_requires_provenance() -> None:
    artifact = {
        "publisher": "Test publisher",
        "url": "https://example.com/sample.csv",
        "release": "v1",
        "retrieved_on": "2026-11-29",
        "access_method": "csv",
        "permission": "pending",
    }
    assert ResearchSubmission.model_validate(
        {"schema_version": 1, "artifact": artifact}
    ).artifact.permission == "pending"

    artifact["permission"] = "approved"
    with pytest.raises(ValidationError, match="Approved artifacts require"):
        ResearchSubmission.model_validate({"schema_version": 1, "artifact": artifact})
