import http from "k6/http";
import { Rate, Trend } from "k6/metrics";

const base = __ENV.BENCH_STAGE_URL;
const mode = __ENV.BENCH_LOAD_MODE;
if (!/^https:\/\/[\w.-]+$/.test(base ?? "") || !["cache-hit", "cache-miss", "recommendation"].includes(mode)) {
  throw new Error("Set the verified HTTPS staging origin and an explicit load mode");
}
const recommendation = mode === "recommendation";
const latency = new Trend("bench_latency", true);
const unexpected = new Rate("bench_unexpected");
const comparable = new Rate("bench_expected_cache_state");
const expectedIterations = recommendation ? 60 : 6000;

export const options = {
  discardResponseBodies: !recommendation,
  scenarios: {
    load: {
      executor: "constant-arrival-rate", rate: recommendation ? 1 : 20,
      timeUnit: "1s", duration: recommendation ? "1m" : "5m",
      preAllocatedVUs: recommendation ? 8 : 20, maxVUs: recommendation ? 12 : 100,
    },
  },
  thresholds: {
    dropped_iterations: ["count==0"],
    iterations: [`count>=${expectedIterations}`],
    bench_unexpected: ["rate<0.01"],
    bench_expected_cache_state: ["rate>0.99"],
    bench_latency: [`p(95)<=${recommendation ? 5000 : mode === "cache-hit" ? 150 : 400}`],
  },
};

const list = `${base}/api/catalog/models?limit=20`;
const searchTerm = __ENV.BENCH_LOAD_SEARCH_TERM?.trim();
if (mode === "cache-miss" && (!searchTerm || searchTerm.length > 80)) {
  throw new Error("Provide a representative published model search term");
}
const search = `${list}&q=${encodeURIComponent(searchTerm ?? "")}`;
const token = __ENV.BENCH_STAGING_LOAD_TOKEN;
if (!token) throw new Error("Provide the scoped staging load token");
const timeout = { timeout: "8s", redirects: 0, headers: { "X-Bench-Staging-Load": token } };

export function setup() {
  if (recommendation) return JSON.parse(__ENV.BENCH_LOAD_RECOMMENDATION ?? "");
  const response = http.get(mode === "cache-hit" ? list : search, { ...timeout, responseType: "text" });
  if (response.status !== 200 || !response.json()?.models?.length) {
    throw new Error(`Warmup returned no published results: HTTP ${response.status}`);
  }
}

export default function runLoad(payload) {
  const result = recommendation
    ? http.post(`${base}/api/recommendations`, JSON.stringify(payload), {
      ...timeout, headers: { ...timeout.headers, "Content-Type": "application/json" },
    })
    : http.get(mode === "cache-hit" ? list : search, timeout);
  const cache = result.headers["X-Bench-Catalog-Cache"];
  const targetState = recommendation || (mode === "cache-hit" ? cache === "HIT" : ["MISS", "BYPASS"].includes(cache));
  const badResponse = result.status !== 200 || (recommendation && !hasUsableResults(result));
  unexpected.add(badResponse);
  comparable.add(!badResponse && targetState);
  if (!badResponse && targetState) latency.add(result.timings.duration);
}

function hasUsableResults(response) {
  try {
    const body = response.json();
    return body.status === "results" && body.publicationId === __ENV.BENCH_PUBLICATION_ID &&
      body.method === "benchmark" && body.judgeOutcome === "fallback" && Array.isArray(body.picks) && body.picks.length > 0;
  } catch {
    return false;
  }
}
