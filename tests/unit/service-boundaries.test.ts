import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/services/evidence", () => ({ getRecommendationEvidence: vi.fn() }));
vi.mock("@/lib/server/catalog", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/server/catalog")>(),
  listCatalogModels: vi.fn().mockResolvedValue({ models: [], nextCursor: null }),
}));
vi.mock("@/lib/server/rate-limit", () => ({ rateLimit: vi.fn() }));

import { GET as publicCatalog } from "@/app/api/catalog/models/route";
import { POST as catalog } from "@/app/api/internal/v1/catalog/route";
import { POST as recommendations } from "@/app/api/internal/v1/recommendations/route";
import { POST as web } from "@/app/api/recommendations/route";
import { listCatalogModels } from "@/lib/server/catalog";
import { getDatabase } from "@/lib/server/db";

function request(body: unknown, token?: string) {
  return new Request("http://localhost/", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("split deployment", () => {
  it("keeps the internal routes off the Web deployment", async () => {
    vi.stubEnv("BENCH_SERVICE", "web");
    expect((await catalog(request({ operation: "summary" }))).status).toBe(404);
    expect((await recommendations(request({}))).status).toBe(404);
    expect(() => getDatabase()).toThrow("Only Catalog");
  });

  it("limits each catalog credential to its authorized operations", async () => {
    vi.stubEnv("BENCH_SERVICE", "catalog");
    vi.stubEnv("BENCH_WEB_CATALOG_TOKEN", "web-token");
    vi.stubEnv("BENCH_RECOMMENDATIONS_CATALOG_TOKEN", "recommendations-token");
    vi.stubEnv("CATALOG_PUBLICATION_ID", "test-release");
    expect((await catalog(request({ operation: "evidence", models: ["a", "b"] }, "web-token"))).status).toBe(403);
    const list = { operation: "list", query: { q: "model", limit: "20" } };
    expect((await catalog(request(list, "recommendations-token"))).status).toBe(403);
    expect((await catalog(request(list, "web-token"))).status).toBe(200);
    expect(listCatalogModels).toHaveBeenCalledWith({ q: "model", limit: 20 });
  });

  it("reports snapshot cache hits without allowing edge storage", async () => {
    vi.stubEnv("BENCH_SERVICE", "web");
    vi.mocked(listCatalogModels).mockResolvedValueOnce({ models: [], nextCursor: null, cacheState: "HIT" });
    const response = await publicCatalog(new Request("https://web.example/api/catalog/models"));
    expect(response.headers.get("x-bench-catalog-cache")).toBe("HIT");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ models: [], nextCursor: null });
  });

  it("preserves the catalog restart response across the Web boundary", async () => {
    vi.stubEnv("BENCH_SERVICE", "web");
    vi.stubEnv("BENCH_CATALOG_URL", "https://catalog.example");
    vi.stubEnv("BENCH_WEB_CATALOG_TOKEN", "web-token");
    const { encodeCatalogCursor } = await import("@/lib/server/catalog-cursor");
    const cursor = encodeCatalogCursor("old-release", "model-a", "test-key");
    const fetchMock = vi.fn(async (_url: URL, options: RequestInit) => {
      expect(JSON.parse(String(options.body))).toEqual({ operation: "list", query: { cursor } });
      return new Response(null, { status: 409 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const actual = await vi.importActual<typeof import("@/lib/server/catalog")>("@/lib/server/catalog");
    vi.mocked(listCatalogModels).mockImplementationOnce(actual.listCatalogModels);
    const response = await publicCatalog(new Request(`https://web.example/api/catalog/models?cursor=${cursor}`));
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("serves the coding publication independently of the model publication", async () => {
    vi.stubEnv("BENCH_SERVICE", "catalog");
    vi.stubEnv("BENCH_WEB_CATALOG_TOKEN", "web-token");
    vi.stubEnv("CATALOG_PUBLICATION_ID", "");
    const response = await catalog(request({ operation: "library", library: "coding" }, "web-token"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: "coding-initial",
      entries: [{ slug: "verify-ai-generated-changes", version: "1" }],
    });
  });

  it("forwards the request without requiring a database or judge credential in Web", async () => {
    vi.stubEnv("BENCH_SERVICE", "web");
    vi.stubEnv("BENCH_RECOMMENDATIONS_URL", "https://recommendations.example");
    vi.stubEnv("BENCH_WEB_RECOMMENDATIONS_TOKEN", "web-token");
    const payload = { prompt: "Compare these models", models: ["a", "b"] };
    const fetchMock = vi.fn(async (url: URL, options: RequestInit) => {
      expect(url.pathname).toBe("/api/internal/v1/recommendations");
      expect(new Headers(options.headers).get("authorization")).toBe("Bearer web-token");
      expect(await new Response(options.body).json()).toEqual(payload);
      return Response.json({ status: "choose_task" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await web(request(payload));
    expect(await response.json()).toEqual({ status: "choose_task" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

it.each([
  { disabled: "0", expectedCalls: 2, expectedJudge: "accepted" },
  { disabled: "1", expectedCalls: 1, expectedJudge: "fallback" },
])("keeps grounded ordering with judge disabled=$disabled", async ({ disabled, expectedCalls, expectedJudge }) => {
  vi.stubEnv("BENCH_JUDGE_DISABLED", disabled);
  vi.stubEnv("BENCH_SERVICE", "recommendations");
  vi.stubEnv("BENCH_CATALOG_URL", "https://catalog.example");
  vi.stubEnv("BENCH_RECOMMENDATIONS_CATALOG_TOKEN", "catalog-token");
  vi.stubEnv("BENCH_WEB_RECOMMENDATIONS_TOKEN", "web-token");
  vi.stubEnv("JUDGE_CHAT_URL", "https://judge.example/chat");
  vi.stubEnv("JUDGE_API_KEY", "judge-token");
  vi.stubEnv("JUDGE_MODEL", "configured-judge");
  const task = "function_tool_calling";
  const models = ["a", "b"];
  const ids = ["1af46952-849e-411a-a277-2982ed7c0501", "1af46952-849e-411a-a277-2982ed7c0502"];
  const fetchMock = vi.fn(async (url: URL, options: RequestInit) => {
    if (url.host === "catalog.example") {
      expect(JSON.parse(String(options.body))).toEqual({ operation: "evidence", models });
      return Response.json({
        publicationId: "fixture",
        candidates: models.map((slug) => ({ slug, name: slug, version: `${slug}-v1`, lifecycle: "active" })),
        rows: models.map((slug, index) => ({
          id: ids[index], version: `${slug}-v1`, protocol: "bfcl-v4-2026-04-standard",
          metric: "accuracy", value: index === 0 ? "90" : "80", unit: "pct", higher: true,
          date: "2026-04-01", snapshot: "c625ab3e-05a5-4308-a23f-72155ea74e89",
          source: "https://publisher.example/results", attribution: "Fixture",
        })),
      });
    }
    expect(url.host).toBe("judge.example");
    const content = JSON.stringify({ task, hasUnverifiedRequirements: false, evidenceIds: [...ids].reverse() });
    return Response.json({ choices: [{ message: { content } }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  const response = await recommendations(request({ prompt: "Choose a model for tool calls", models, task }, "web-token"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    status: "results", method: "benchmark", publicationId: "fixture", judgeOutcome: expectedJudge,
    picks: [{ slug: "a" }, { slug: "b" }],
  });
  expect(fetchMock).toHaveBeenCalledTimes(expectedCalls);
});
