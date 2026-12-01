"""Validate a research handoff without fetching or publishing its evidence."""

from __future__ import annotations

import argparse
from datetime import date
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, HttpUrl, ValidationError, model_validator


class ResearchRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class Artifact(ResearchRecord):
    publisher: str
    url: HttpUrl
    release: str
    retrieved_on: date
    access_method: str
    permission: Literal["approved", "restricted", "pending"]
    license: str | None = None
    permission_source: HttpUrl | None = None
    attribution: str | None = None

    @model_validator(mode="after")
    def require_approval_basis(self) -> Artifact:
        if self.permission == "approved" and not (
            self.license and self.permission_source and self.attribution
        ):
            raise ValueError(
                "Approved artifacts require a license, permission source and attribution"
            )
        return self


class ModelRelease(ResearchRecord):
    publisher: str
    release: str
    source: HttpUrl
    endpoint_or_artifact: str | None = None
    aliases: list[str] = []
    lifecycle: Literal["active", "deprecated", "shut_down", "unknown"] = "unknown"
    capabilities: dict[str, HttpUrl] = {}
    deployment_facts: dict[str, HttpUrl] = {}


class Observation(ResearchRecord):
    raw_model_name: str
    model_version: str | None = None
    task: str
    benchmark_version: str
    protocol: str
    metric: str
    unit: str
    value: float | None
    evaluated_on: date
    conditions: dict[str, str] = {}


class Gap(ResearchRecord):
    issue: str
    next_source: HttpUrl | None = None


class ResearchSubmission(ResearchRecord):
    schema_version: Literal[1]
    artifact: Artifact
    models: list[ModelRelease] = []
    observations: list[Observation] = []
    gaps: list[Gap] = []


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("submission", type=Path)
    args = parser.parse_args()
    try:
        submission = ResearchSubmission.model_validate_json(args.submission.read_bytes())
    except (OSError, ValidationError) as exc:
        parser.exit(1, f"{exc}\n")
    unresolved = sum(row.model_version is None for row in submission.observations)
    print(
        f"Valid v1 handoff. Permission: {submission.artifact.permission}. "
        f"Models: {len(submission.models)}. Observations: {len(submission.observations)}. "
        f"Unresolved identities: {unresolved}. Gaps: {len(submission.gaps)}."
    )


if __name__ == "__main__":
    main()
