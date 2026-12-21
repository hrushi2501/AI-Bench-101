import assert from "node:assert/strict";
import test from "node:test";
import { assertIsolatedProjects, assertRun, assertStagingEvidence } from "./release.mjs";

const sha = "a".repeat(40);
const repository = "bench101/app";
const ci = {
  id: 5,
  path: ".github/workflows/ci.yml",
  head_sha: sha,
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "success",
  head_repository: { full_name: repository },
};

test("accepts an exact completed main push and rejects other sources", () => {
  assertRun(ci, ci.path, sha, ["push"], repository);
  for (const override of [
    { path: ".github/workflows/other.yml" },
    { status: "in_progress" },
    { conclusion: "skipped" },
    { head_sha: "b".repeat(40) },
    { head_branch: "staging" },
    { event: "pull_request" },
    { head_repository: { full_name: "fork/app" } },
  ]) {
    assert.throws(() => assertRun({ ...ci, ...override }, ci.path, sha, ["push"], repository));
  }
});

const services = {
  web: { id: "dpl_web", url: "https://web-abc123.vercel.app" },
  catalog: { id: "dpl_catalog", url: "https://catalog-abc123.vercel.app" },
  recommendations: { id: "dpl_rec", url: "https://recommendations-abc123.vercel.app" },
};
const baseline = {
  web: { id: "dpl_baselineWeb", url: "https://baseline-web.vercel.app" },
  recommendations: { id: "dpl_baselineRec", url: "https://baseline-rec.vercel.app" },
};
const projects = { web: "prj_web", catalog: "prj_catalog", recommendations: "prj_rec" };
const staging = { projects, sha, runId: 12, environment: "staging", publicationId: "11111111-1111-1111-1111-111111111111:1", services, baseline };
const verification = { sha, stagingRunId: 12, stagingWebUrl: services.web.url, baselineWebUrl: baseline.web.url, publicationId: staging.publicationId, status: "passed" };

test("requires successful quality evidence for the exact staging deployment", () => {
  assertStagingEvidence(sha, "12", staging, verification);
  for (const override of [
    { stagingRunId: 13 },
    { stagingWebUrl: "https://old.vercel.app" },
    { baselineWebUrl: "https://old-baseline.vercel.app" },
    { sha: "b".repeat(40) },
    { status: "failed" },
    { publicationId: staging.publicationId.replace(":1", ":2") },
  ]) {
    assert.throws(() => assertStagingEvidence(sha, "12", staging, { ...verification, ...override }));
  }
  assert.throws(() => assertStagingEvidence(sha, "12", { ...staging, services: {} }, verification));
  assert.throws(() => assertStagingEvidence(sha, "12", { ...staging, baseline: services }, verification));
});

test("requires six distinct staging and production project IDs", () => {
  assertIsolatedProjects(projects, ["prj_stageweb", "prj_stagecat", "prj_stagerec"]);
  assert.throws(() => assertIsolatedProjects(projects, ["prj_stageweb", "prj_catalog", "prj_stagerec"]));
  assert.throws(() => assertIsolatedProjects({ ...projects, web: projects.catalog }));
});
