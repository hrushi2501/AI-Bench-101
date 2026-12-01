import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const setMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const evalMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock("@upstash/redis", () => ({
  Redis: class MockRedis {
    get = getMock;
    set = setMock;
    eval = evalMock;
  },
}));

describe("cache helpers", () => {
  let savedUrl: string | undefined;
  let savedToken: string | undefined;

  beforeEach(() => {
    savedUrl = process.env.UPSTASH_REDIS_REST_URL;
    savedToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (savedUrl === undefined) {
      delete process.env.UPSTASH_REDIS_REST_URL;
    } else {
      process.env.UPSTASH_REDIS_REST_URL = savedUrl;
    }
    if (savedToken === undefined) {
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
    } else {
      process.env.UPSTASH_REDIS_REST_TOKEN = savedToken;
    }
  });

  it("formats publication cache keys distinctly and exposes publicCatalogCacheControl", async () => {
    const { publicCatalogCacheControl, publicationCacheKey } = await import("@/lib/server/cache");

    expect(publicationCacheKey("pub-2026-11", "models:first:v1")).toBe(
      "bench101:publication:pub-2026-11:models:first:v1",
    );
    expect(publicationCacheKey("pub-1", "models:first:v1")).not.toBe(
      publicationCacheKey("pub-2", "models:first:v1"),
    );
    expect(publicCatalogCacheControl).toBe(
      "public, s-maxage=300, stale-while-revalidate=3600",
    );
  });

  it("executes fn directly when Redis env vars are unset", async () => {
    const { cachedQuery, getCache } = await import("@/lib/server/cache");
    const fn = vi.fn(async () => ["row-1"]);

    expect(getCache()).toBeNull();
    await expect(cachedQuery("k1", 300, fn)).resolves.toEqual(["row-1"]);
    await expect(cachedQuery("k1", 300, fn)).resolves.toEqual(["row-1"]);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(getMock).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();
  });

  it("returns cached value on Redis hit without invoking fn or set", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    getMock.mockResolvedValueOnce({ value: ["cached-row"] });

    const { cachedQuery } = await import("@/lib/server/cache");
    const fn = vi.fn(async () => ["fresh-row"]);

    await expect(cachedQuery("k-hit", 300, fn)).resolves.toEqual(["cached-row"]);
    expect(getMock).toHaveBeenCalledWith("k-hit");
    expect(fn).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();
  });

  it("invokes fn and populates Redis with { ex: ttlSec } on cache miss", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    getMock.mockResolvedValueOnce(null);
    setMock.mockResolvedValueOnce("OK");

    const { cachedQuery } = await import("@/lib/server/cache");
    const fn = vi.fn(async () => ({ items: [1, 2] }));

    await expect(cachedQuery("k-miss", 300, fn)).resolves.toEqual({ items: [1, 2] });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith(
      "k-miss",
      { value: { items: [1, 2] } },
      { ex: 300 },
    );
  });

  it("degrades gracefully when Redis get or set rejects", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    getMock.mockRejectedValueOnce(new Error("Redis read failed"));
    setMock.mockRejectedValueOnce(new Error("Redis write failed"));

    const { cachedQuery } = await import("@/lib/server/cache");
    const fn = vi.fn(async () => "fallback-data");

    await expect(cachedQuery("k-err", 300, fn)).resolves.toBe("fallback-data");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent singleflight requests and cleans up pending state on rejection", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    getMock.mockResolvedValue(null);
    setMock.mockResolvedValue("OK");

    const { cachedQuery } = await import("@/lib/server/cache");

    let resolveSlow!: (value: string) => void;
    const slowFn = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveSlow = resolve;
        }),
    );

    const p1 = cachedQuery("same-key", 300, slowFn);
    const p2 = cachedQuery("same-key", 300, slowFn);

    await vi.waitFor(() => {
      expect(slowFn).toHaveBeenCalledTimes(1);
    });
    resolveSlow("coalesced");
    await expect(Promise.all([p1, p2])).resolves.toEqual(["coalesced", "coalesced"]);
    expect(getMock).toHaveBeenCalledTimes(1);

    const failingFn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce("recovered");

    await expect(cachedQuery("retry-key", 300, failingFn)).rejects.toThrow("transient");
    await expect(cachedQuery("retry-key", 300, failingFn)).resolves.toBe("recovered");
    expect(failingFn).toHaveBeenCalledTimes(2);
  });
});
