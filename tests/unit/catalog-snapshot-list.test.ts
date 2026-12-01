import { afterEach, describe, expect, it, vi } from "vitest";
import { listCatalogModels } from "@/lib/server/catalog";

const { execute, cache } = vi.hoisted(() => ({
  execute: vi.fn(),
  cache: vi.fn(),
}));
vi.mock("@/lib/server/db", () => ({ getDatabase: () => ({ execute }) }));
vi.mock("@/lib/server/cache", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/server/cache")>(),
  cachedQueryWithStatus: cache,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  execute.mockReset();
  cache.mockReset();
});

function enableSnapshots() {
  vi.stubEnv("BENCH_SERVICE", "");
  vi.stubEnv("CATALOG_SNAPSHOT_LIST", "1");
  vi.stubEnv("CATALOG_CURSOR_SECRET", "fixture-only-snapshot-signing-secret");
}

describe("snapshot catalog generation safety", () => {
  it("does not serve a cached page if PostgreSQL has no active publication", async () => {
    enableSnapshots();
    execute.mockResolvedValueOnce([]);
    await expect(listCatalogModels({})).rejects.toThrow("No active catalog publication");
    expect(cache).not.toHaveBeenCalled();
  });

  it("scopes the same release to a new cache key after generation changes", async () => {
    enableSnapshots();
    execute.mockResolvedValueOnce([{ id: "fixture", generation: "2" }])
      .mockResolvedValueOnce([{ id: "fixture", generation: "3" }]);
    cache.mockResolvedValue({ value: [], state: "HIT" });
    await listCatalogModels({});
    await listCatalogModels({});
    expect(cache.mock.calls.map(([key]) => key)).toEqual([
      "bench101:publication:fixture:2:models:snapshot:v1",
      "bench101:publication:fixture:3:models:snapshot:v1",
    ]);
  });
});
