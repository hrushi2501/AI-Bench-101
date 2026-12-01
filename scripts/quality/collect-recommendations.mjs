import { readFileSync } from "node:fs";
import { bindHeldOutDataset } from "./bind-held-out.mjs";
import { evaluationCases, scoreRecommendations } from "./score-recommendations.mjs";

const { BENCH_STAGE_URL, BENCH_BASELINE_URL, BENCH_PUBLICATION_ID, BENCH_JUDGE_VERSION, BENCH_STAGING_LOAD_TOKEN, BENCH_EVIDENCE_BINDINGS } = process.env;
const rawData = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!BENCH_STAGING_LOAD_TOKEN || !BENCH_JUDGE_VERSION || !BENCH_PUBLICATION_ID || !rawData.datasetId ||
    !Array.isArray(rawData.cases) || rawData.cases.length < 30 || rawData.cases.length > 100) {
  throw new Error("Provide a versioned held-out dataset with 30–100 cases for the staged publication");
}
if (rawData.publicationId !== "STAGED_PUBLICATION_REQUIRED" && rawData.publicationId !== BENCH_PUBLICATION_ID) {
  throw new Error(`Held-out dataset publicationId ${rawData.publicationId} does not match ${BENCH_PUBLICATION_ID}`);
}
const bindings = BENCH_EVIDENCE_BINDINGS ? JSON.parse(readFileSync(BENCH_EVIDENCE_BINDINGS, "utf8")) : null;
const data = bindings
  ? bindHeldOutDataset(rawData, { publicationId: BENCH_PUBLICATION_ID, bindings })
  : { ...rawData, publicationId: BENCH_PUBLICATION_ID };
const { cases } = data;
const references = evaluationCases.parse(cases.map(({ id, shortlist, expected, pickCount, acceptable, eligibleEvidence }) => ({ id, shortlist, expected, pickCount, acceptable, eligibleEvidence })));
const rankedCases = references.filter(({ expected }) => expected === "rank").length;
if (rankedCases < 20 || references.length - rankedCases < 5) {
  throw new Error("Include at least 20 ranked cases and five abstention cases");
}
const outcomes = { results: "rank", choose_task: "clarify", unverified_requirements: "unverified_requirements" };

function endpoint(origin) {
  if (!origin) throw new Error("Both staging and deterministic baseline URLs are required");
  const url = new URL("/api/recommendations", origin);
  if (url.protocol !== "https:") throw new Error("Evaluation requires an HTTPS target");
  return url;
}

async function run(url, { id, prompt, shortlist, task, scope }) {
  const start = performance.now();
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/json", "X-Bench-Staging-Load": BENCH_STAGING_LOAD_TOKEN },
    body: JSON.stringify({ prompt, models: shortlist, task, ...(scope ? { scope } : {}) }),
  });
  if (!response.ok) throw new Error(`Evaluation request failed for ${id} with HTTP ${response.status}`);
  const payload = await response.json();
  if (!Object.hasOwn(outcomes, payload.status)) throw new Error(`Unexpected outcome for ${id}`);
  if (payload.publicationId !== data.publicationId) {
    throw new Error(`Publication changed during evaluation for ${id}`);
  }
  if (!["accepted", "fallback"].includes(payload.judgeOutcome)) throw new Error(`Missing judge outcome for ${id}`);
  return {
    judgeOutcome: payload.judgeOutcome,
    durationMs: performance.now() - start,
    id, outcome: payload.status === "results" && payload.picks?.length === 0 ? "insufficient" : outcomes[payload.status],
    picks: (payload.picks ?? []).map(({ slug, evidence }) => ({ model: slug, evidenceId: evidence.id })),
  };
}

for (const item of cases) {
  if (typeof item.prompt !== "string" || !item.prompt.trim() || item.prompt.length > 4000 ||
      (item.expected === "rank" && !item.task)) throw new Error(`Invalid evaluation request: ${item.id}`);
}
const baseline = [], assisted = [];
const baselineUrl = endpoint(BENCH_BASELINE_URL), assistedUrl = endpoint(BENCH_STAGE_URL);
if (baselineUrl.origin === assistedUrl.origin) throw new Error("Use a separate deterministic baseline");
for (const item of cases) {
  const [baselineResult, assistedResult] = await Promise.all([run(baselineUrl, item), run(assistedUrl, item)]);
  baseline.push(baselineResult);
  assisted.push(assistedResult);
}
const ordered = assisted.map(({ durationMs }) => durationMs).sort((a, b) => a - b);
const recommendationP95Ms = ordered[Math.ceil(ordered.length * 0.95) - 1];
const withoutDuration = (items) => items.map(({ id, outcome, picks }) => ({ id, outcome, picks }));
const report = scoreRecommendations({
  datasetId: data.datasetId, publicationId: data.publicationId, judgeVersion: BENCH_JUDGE_VERSION,
  cases: references, baseline: withoutDuration(baseline), assisted: withoutDuration(assisted),
});
const assistedJudgeResponses = assisted.filter(({ judgeOutcome }) => judgeOutcome === "accepted").length;
const baselineJudgeResponses = baseline.filter(({ judgeOutcome }) => judgeOutcome === "accepted").length;
const passes = report.passes && recommendationP95Ms <= 5000 && assistedJudgeResponses > 0 && baselineJudgeResponses === 0;
console.log(JSON.stringify({
  ...report,
  evaluationMode: "live_staging",
  boundPublicationId: data.publicationId,
  recommendationP95Ms,
  assistedJudgeResponses,
  baselineJudgeResponses,
  passes,
}, null, 2));
if (!passes) process.exitCode = 1;
