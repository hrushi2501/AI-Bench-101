import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const env = process.env;
const roles = ["catalog", "recommendations", "web"];
const cli = "vercel@68.0.0";
const runId = (value) => /^\d+$/.test(value ?? "");
const sha = (value) => /^[a-f0-9]{40}$/.test(value ?? "");
const id = (value) => /^dpl_[a-zA-Z0-9]+$/.test(value ?? "");
const publication = (value) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}:[1-9][0-9]*$/.test(value ?? "");
const deployHost = (value) => /^[a-z\d-]+\.vercel\.app$/.test(value ?? "");
const requireValue = (key) => {
  assert(env[key]?.trim(), `Missing required configuration: ${key}`);
  return env[key];
};

async function json(url, token) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  assert(response.ok, `${new URL(url).pathname} returned HTTP ${response.status}`);
  return response.json();
}

async function github(path) {
  return json(`https://api.github.com/repos/${requireValue("GITHUB_REPOSITORY")}${path}`, requireValue("GH_TOKEN"));
}

async function currentHead() {
  return (await github("/branches/main")).commit.sha;
}

export function assertRun(run, path, revision, events, repository = env.GITHUB_REPOSITORY) {
  assert(run.path === path && run.head_sha === revision && run.head_branch === "main" &&
    events.includes(run.event) && run.status === "completed" && run.conclusion === "success" &&
    run.head_repository?.full_name === repository,
  `Run ${run.id} is not an eligible successful ${path} run for ${revision}`);
}

async function verifyCI() {
  const revision = requireValue("RELEASE_SHA");
  assert(sha(revision), "Invalid release revision");
  assert(await currentHead() === revision, "Release revision is no longer main HEAD");
  const trigger = env.CI_RUN_ID;
  assert(!trigger || runId(trigger), "Invalid CI run ID");
  const run = trigger
    ? await github(`/actions/runs/${trigger}`)
    : (await github(`/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${revision}`)).workflow_runs[0];
  assert(run, "No CI push run exists for this revision");
  assertRun(run, ".github/workflows/ci.yml", revision, ["push"]);
  const jobs = (await github(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`)).jobs;
  const gates = jobs.filter(({ name }) => name === "quality-gate");
  assert(gates.length === 1 && gates[0].conclusion === "success", "The exact CI attempt must pass quality-gate");
  appendFileSync(requireValue("GITHUB_OUTPUT"), `sha=${revision}\nci_run_id=${run.id}\n`);
  console.log(`Verified release commit ${revision} with CI run ${run.id}.`);
}

function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

async function verifyEvidence() {
  const revision = requireValue("RELEASE_SHA");
  const stagingId = requireValue("STAGING_RUN_ID");
  const verificationId = requireValue("VERIFICATION_RUN_ID");
  assert(runId(stagingId) && runId(verificationId), "Invalid release evidence run IDs");
  const [stagingRun, verificationRun] = await Promise.all([
    github(`/actions/runs/${stagingId}`), github(`/actions/runs/${verificationId}`),
  ]);
  // A workflow_run deployment has the CI source SHA in its artifact. The workflow
  // run's own head still has to match it before its evidence can be promoted.
  assertRun(stagingRun, ".github/workflows/deploy.yml", revision, ["workflow_run", "workflow_dispatch"]);
  assertRun(verificationRun, ".github/workflows/staging-quality.yml", revision, ["workflow_dispatch"]);
  const staging = readJSON(requireValue("STAGING_MANIFEST"));
  const verified = readJSON(requireValue("VERIFICATION_MANIFEST"));
  assertStagingEvidence(revision, stagingId, staging, verified);
  appendFileSync(requireValue("GITHUB_OUTPUT"), `staging_projects=${roles.map((role) => staging.projects[role]).join(",")}\n`);
  console.log(`Verified staging ${stagingId} and quality run ${verificationId}.`);
}

export function assertStagingEvidence(revision, stagingId, staging, verified) {
  assert(staging.sha === revision && String(staging.runId) === stagingId &&
    staging.environment === "staging" && publication(staging.publicationId),
  "Staging manifest does not identify the requested revision and run");
  assertIsolatedProjects(staging.projects);
  for (const role of roles) {
    const service = staging.services?.[role];
    assert(id(service?.id) && /^https:\/\/[a-z\d-]+\.vercel\.app$/.test(service?.url ?? ""),
      `Invalid staged ${role} deployment`);
  }
  assert(id(staging.baseline?.web?.id) && id(staging.baseline?.recommendations?.id) &&
    staging.baseline.web.id !== staging.services.web.id &&
    staging.baseline.recommendations.id !== staging.services.recommendations.id &&
    [staging.baseline.web, staging.baseline.recommendations].every(({ url }) => /^https:\/\/[a-z\d-]+\.vercel\.app$/.test(url ?? "")),
  "Invalid deterministic staging baseline");
  assert(verified.sha === revision && String(verified.stagingRunId) === stagingId &&
    verified.stagingWebUrl === staging.services.web.url && verified.baselineWebUrl === staging.baseline.web.url &&
    verified.publicationId === staging.publicationId && verified.status === "passed",
  "Staging verification does not match the requested release");
}

export function assertIsolatedProjects(projects, otherIds = []) {
  const ids = roles.map((role) => projects?.[role]);
  assert(ids.every((project) => /^prj_[a-z0-9]+$/i.test(project ?? "")) &&
    new Set(ids).size === roles.length && ids.every((project) => !otherIds.includes(project)),
  "Use three separate projects with no overlap between staging and production");
}

function projectId(role) {
  const project = requireValue(`VERCEL_${role.toUpperCase()}_PROJECT_ID`);
  assert(/^prj_[a-z\d]+$/i.test(project), `Invalid ${role} project ID`);
  return project;
}

function vercel(role, args, capture = false) {
  return execFileSync("npx", ["--yes", cli, ...args, "--token", requireValue("VERCEL_TOKEN")], {
    env: { ...env, VERCEL_PROJECT_ID: projectId(role), VERCEL_TELEMETRY_DISABLED: "1" },
    encoding: "utf8",
    stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
    timeout: 15 * 60_000,
  });
}

function vercelApi(path) {
  return json(`https://api.vercel.com${path}?teamId=${encodeURIComponent(requireValue("VERCEL_ORG_ID"))}`,
    requireValue("VERCEL_TOKEN"));
}

async function deploy(role, revision, candidateEnv, variant = "candidate") {
  const overrides = { BENCH_SERVICE: role, ...candidateEnv };
  const options = Object.entries(overrides).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
  const stdout = vercel(role, ["deploy", "--prod", "--skip-domain", "--yes",
    "--meta", `benchReleaseSha=${revision}`, "--meta", `benchReleaseRole=${role}`,
    "--meta", `benchReleaseVariant=${variant}`, ...options], true);
  const url = new URL(stdout.trim());
  assert(url.protocol === "https:" && deployHost(url.hostname) && url.href === `https://${url.hostname}/`,
    "Vercel returned an invalid deployment URL");
  const details = await vercelApi(`/v13/deployments/${url.hostname}`);
  assert(details.projectId === projectId(role) && details.readyState === "READY" && details.target === "production" &&
    details.meta?.benchReleaseSha === revision && details.meta?.benchReleaseRole === role &&
    details.meta?.benchReleaseVariant === variant &&
    details.url === url.hostname && id(details.id), `Unable to verify the deployed ${role} project and revision`);
  return { id: details.id, url: url.origin };
}

async function request(url, path, { status = 200, body, token, headers } = {}) {
  const result = await fetch(`${url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  assert(result.status === status, `${new URL(url).host}${path} returned ${result.status}; expected ${status}`);
  return result;
}

async function smokeWeb(url, snapshot = false) {
  const health = await request(url, "/api/health");
  assert((await health.json()).service === "bench101-web" && health.headers.get("cache-control")?.includes("no-store"),
    "Web health contract changed");
  const catalog = await request(url, "/api/catalog/models?limit=2", {
    headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
  });
  const result = await catalog.json();
  assert(Array.isArray(result.models) && result.models.length > 0 && result.models.length <= 2,
    "Catalog returned no published models or exceeded the request limit");
  assert(result.models.every(({ slug }) => typeof slug === "string") &&
    (result.nextCursor === null || typeof result.nextCursor === "string"),
  "Catalog list no longer matches the v1 Web contract");
  if (snapshot) {
    const first = await request(url, "/api/catalog/models?limit=1");
    const page = await first.json();
    if (page.nextCursor) {
      const next = await request(url, `/api/catalog/models?limit=1&cursor=${encodeURIComponent(page.nextCursor)}`);
      const continuation = await next.json();
      assert(continuation.models?.length === 1 && continuation.models[0]?.slug !== page.models[0]?.slug,
        "Snapshot cursor did not continue the existing catalog list contract");
    }
    assert(catalog.headers.get("cache-control")?.includes("no-store") &&
      catalog.headers.get("x-bench-catalog-cache") === "BYPASS",
    "Snapshot catalog must bypass edge caching for this request");
  }
}

async function smokeSplit(services, publicationId, baseline = false) {
  const catalog = "/api/internal/v1/catalog";
  const recommendations = "/api/internal/v1/recommendations";
  const list = { operation: "list", query: { limit: "2" } };
  const evidence = { operation: "evidence", models: [requireValue("SMOKE_MODEL_A"), requireValue("SMOKE_MODEL_B")] };
  const compare = { prompt: "Compare these releases for function and tool calling.", models: evidence.models,
    task: "function_tool_calling" };
  for (const role of roles) {
    const health = await request(services[role].url, "/api/health");
    assert((await health.json()).service === `bench101-${role}`, `Wrong runtime role for ${role}`);
  }
  await request(services.catalog.url, catalog, { body: list, status: 404 });
  await request(services.catalog.url, catalog, { body: evidence, token: env.BENCH_WEB_CATALOG_TOKEN, status: 403 });
  await request(services.catalog.url, catalog, { body: list, token: env.BENCH_RECOMMENDATIONS_CATALOG_TOKEN, status: 403 });
  const packet = await (await request(services.catalog.url, catalog, {
    body: evidence, token: env.BENCH_RECOMMENDATIONS_CATALOG_TOKEN,
  })).json();
  assert(packet.publicationId === publicationId && packet.candidates?.length === 2 &&
    packet.rows?.some(({ protocol }) => protocol === "bfcl-v4-2026-04-standard"),
  "Release smoke models must have published tool-calling evidence");
  await request(services.recommendations.url, recommendations, { body: compare, status: 404 });
  await request(services.recommendations.url, recommendations, {
    body: {}, token: env.BENCH_WEB_RECOMMENDATIONS_TOKEN, status: 400,
  });
  await request(services.web.url, catalog, { body: list, status: 404 });
  await smokeWeb(services.web.url, true);
  const result = await request(services.web.url, "/api/recommendations", { body: compare });
  const payload = await result.json();
  assert(payload.status === "results" && payload.publicationId === publicationId &&
    payload.picks?.length === 2 && payload.picks.every(({ slug, evidence: citation }) =>
      evidence.models.includes(slug) && packet.rows.some(({ id }) => id === citation?.id)) &&
    result.headers.get("cache-control")?.includes("no-store") && (!baseline || (payload.method === "benchmark" && payload.judgeOutcome === "fallback")),
  "Recommendation smoke did not return grounded picks for the expected publication");
}

async function smokeDataAPI() {
  const origin = env.SUPABASE_URL;
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  if (!origin && !key) return;
  assert(origin && key, "Configure both Supabase Data API smoke settings");
  const target = new URL("/rest/v1/public_leaderboard_results", origin);
  assert(target.protocol === "https:", "Supabase Data API requires HTTPS");
  target.searchParams.set("source_slug", "ilike.*livebench*");
  target.searchParams.set("select", "benchmark_slug");
  const response = await fetch(target, {
    headers: { apikey: key },
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  assert(response.ok, `Supabase Data API smoke returned HTTP ${response.status}`);
  const rows = await response.json();
  assert(Array.isArray(rows) && rows.length === 0, "Supabase Data API exposed restricted benchmark results");
}

async function matchAlias(host, expected) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const alias = await vercelApi(`/v4/aliases/${host}`);
    if (alias.deploymentId === expected) return;
    await setTimeout(5_000);
  }
  throw new Error(`Web alias did not reach deployment ${expected}`);
}

async function release(environment) {
  const revision = requireValue("RELEASE_SHA");
  assert(sha(revision), "Invalid release revision");
  assert(await currentHead() === revision, "Release revision is no longer main HEAD");
  const checkedOut = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert(checkedOut === revision, "Checkout does not match the release revision");
  const projects = Object.fromEntries(roles.map((role) => [role, projectId(role)]));
  const stagingProjects = environment === "production" ? requireValue("STAGING_PROJECTS").split(",") : [];
  if (environment === "production") {
    assert(stagingProjects.length === roles.length, "Missing verified staging project IDs");
  }
  assertIsolatedProjects(projects, stagingProjects);
  for (const key of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "DATABASE_URL", "DATABASE_INTROSPECTION_URL",
    "BENCH_WEB_CATALOG_TOKEN", "BENCH_WEB_RECOMMENDATIONS_TOKEN", "BENCH_RECOMMENDATIONS_CATALOG_TOKEN",
    "SMOKE_MODEL_A", "SMOKE_MODEL_B"]) requireValue(key);
  assert(new Set([
    env.BENCH_WEB_CATALOG_TOKEN, env.BENCH_WEB_RECOMMENDATIONS_TOKEN,
    env.BENCH_RECOMMENDATIONS_CATALOG_TOKEN,
  ]).size === 3, "Use three distinct service credentials");
  assert(env.SMOKE_MODEL_A !== env.SMOKE_MODEL_B, "Choose distinct recommendation smoke models");
  const production = environment === "production";
  assert(Boolean(env.SUPABASE_URL) === Boolean(env.SUPABASE_PUBLISHABLE_KEY),
    "Configure both Supabase Data API smoke settings or neither");
  let liveUrl;
  let previousWebId;
  if (production) {
    const domain = requireValue("WEB_DOMAIN");
    assert(/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain), "WEB_DOMAIN must be a bare host name");
    liveUrl = `https://${domain}`;
    const alias = await vercelApi(`/v4/aliases/${domain}`);
    assert(id(alias.deploymentId), "Production must have a rollback deployment");
    const previous = await vercelApi(`/v13/deployments/${alias.deploymentId}`);
    assert(previous.projectId === projectId("web") && previous.readyState === "READY",
      "Rollback target must belong to the Web project and be ready");
    previousWebId = alias.deploymentId;
    await smokeWeb(liveUrl);
  }

  const migrationVersions = execFileSync("bash", ["scripts/release/migrate.sh"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 120_000,
  }).trim().split("\n").filter(Boolean);
  const publicationId = execFileSync("bash", ["scripts/release/migrate.sh", "--publication"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 120_000,
  }).trim();
  assert(publication(publicationId), "Initialize a reviewed PostgreSQL publication before deploying");
  if (liveUrl) await smokeWeb(liveUrl);
  await smokeDataAPI();
  // The ingress pins deployment URLs. Promoting it switches the whole serving
  // group, while the previous ingress continues pointing to the previous group.
  // Cursor signing is configured as a Catalog project secret.
  const catalog = await deploy("catalog", revision, { CATALOG_SNAPSHOT_LIST: "1" });
  const recommendations = await deploy("recommendations", revision, {
    BENCH_CATALOG_URL: catalog.url, BENCH_JUDGE_DISABLED: "0",
  });
  const web = await deploy("web", revision, {
    BENCH_CATALOG_URL: catalog.url,
    BENCH_RECOMMENDATIONS_URL: recommendations.url,
    BENCH_DEPLOY_ENV: environment,
    CATALOG_SNAPSHOT_LIST: "1",
  });
  const services = { catalog, recommendations, web };
  await smokeSplit(services, publicationId);
  const manifest = { sha: revision, runId: requireValue("GITHUB_RUN_ID"), environment, publicationId, migrationVersions,
    ciRunId: requireValue("CI_RUN_ID"), projects, services, previousWebId };
  if (!production) {
    const baselineRecommendations = await deploy("recommendations", revision, {
      BENCH_CATALOG_URL: catalog.url, BENCH_JUDGE_DISABLED: "1",
    }, "baseline");
    const baselineWeb = await deploy("web", revision, {
      BENCH_CATALOG_URL: catalog.url,
      BENCH_RECOMMENDATIONS_URL: baselineRecommendations.url,
      BENCH_DEPLOY_ENV: "staging",
      CATALOG_SNAPSHOT_LIST: "1",
    }, "baseline");
    assert(baselineWeb.id !== web.id && baselineRecommendations.id !== recommendations.id,
      "Candidate and deterministic baseline must use distinct deployments");
    await smokeSplit({ catalog, recommendations: baselineRecommendations, web: baselineWeb }, publicationId, true);
    manifest.baseline = { web: baselineWeb, recommendations: baselineRecommendations };
  }
  if (production) {
    assert(await currentHead() === revision, "Main changed before production promotion");
    const host = new URL(liveUrl).hostname;
    const alias = await vercelApi(`/v4/aliases/${host}`);
    assert(alias.deploymentId === previousWebId, "Production ingress changed during candidate preparation");
    try {
      vercel("web", ["promote", web.id, "--yes"]);
      await matchAlias(host, web.id);
      await smokeSplit({ ...services, web: { ...web, url: liveUrl } }, publicationId);
    } catch (error) {
      const current = await vercelApi(`/v4/aliases/${host}`);
      if (current.deploymentId === web.id) {
        vercel("web", ["rollback", previousWebId, "--yes"]);
        await matchAlias(host, previousWebId);
        await smokeWeb(liveUrl);
      }
      throw error;
    }
    manifest.stagingRunId = requireValue("STAGING_RUN_ID");
    manifest.verificationRunId = requireValue("VERIFICATION_RUN_ID");
  }
  const path = production ? "production-release.json" : "staging-release.json";
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Verified ${environment} release ${revision} on ${web.url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2];
    if (mode === "verify-ci") await verifyCI();
    else if (mode === "verify-evidence") await verifyEvidence();
    else if (mode === "staging" || mode === "production") await release(mode);
    else throw new Error("Expected verify-ci, verify-evidence, staging, or production");
  } catch (error) {
    // Child command arguments can include a credential. Report a controlled message.
    console.error(Object.hasOwn(error, "cmd") ? "Release subprocess failed" : error.message);
    process.exitCode = 1;
  }
}
