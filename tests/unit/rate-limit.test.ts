import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const evalMock = vi.fn<(...args: unknown[]) => Promise<number>>();
const getMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const setMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock("@upstash/redis", () => ({
  Redis: class MockRedis {
    eval = evalMock;
    get = getMock;
    set = setMock;
  },
}));

function makeRequest(forwardedFor?: string): Request {
  const headers = new Headers();
  if (forwardedFor !== undefined) {
    headers.set("x-vercel-forwarded-for", forwardedFor);
  }
  return new Request("https://example.test/api/catalog/models", { headers });
}

describe("rateLimit", () => {
  let savedUrl: string | undefined;
  let savedToken: string | undefined;
  let savedVercel: string | undefined;

  beforeEach(() => {
    savedUrl = process.env.UPSTASH_REDIS_REST_URL;
    savedToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    savedVercel = process.env.VERCEL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.VERCEL;
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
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
    if (savedVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = savedVercel;
    }
  });

  it("only raises the quota for an authenticated staging load", async () => {
    vi.stubEnv("BENCH_STAGING_LOAD_TOKEN", "fixture-staging-load-token");
    vi.stubEnv("BENCH_DEPLOY_ENV", "production");
    const { rateLimit } = await import("@/lib/server/rate-limit");
    const authorized = new Request("https://example.test/api/catalog/models", {
      headers: { "x-bench-staging-load": "fixture-staging-load-token" },
    });
    expect(await rateLimit(authorized, "catalog", 1)).toBeUndefined();
    expect((await rateLimit(authorized, "catalog", 1))?.status).toBe(429);
    vi.stubEnv("BENCH_DEPLOY_ENV", "staging");
    expect(await rateLimit(authorized, "catalog", 1)).toBeUndefined();
    expect(await rateLimit(authorized, "catalog", 1)).toBeUndefined();
    expect((await rateLimit(makeRequest(), "catalog", 1))?.status).toBe(429);
  });

  it("falls back to in-memory limiting when Upstash env vars are unset", async () => {
    const { rateLimit } = await import("@/lib/server/rate-limit");
    const req = makeRequest();

    expect(await rateLimit(req, "catalog", 3)).toBeUndefined();
    expect(await rateLimit(req, "catalog", 3)).toBeUndefined();
    expect(await rateLimit(req, "catalog", 3)).toBeUndefined();

    const blocked = await rateLimit(req, "catalog", 3);
    expect(blocked).toBeInstanceOf(Response);
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Cache-Control")).toBe("no-store");
    const retryAfter = blocked?.headers.get("Retry-After") ?? "";
    expect(retryAfter).toMatch(/^[1-9]\d*$/);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    expect(Number(retryAfter)).toBeLessThanOrEqual(60);
    await expect(blocked?.json()).resolves.toEqual({ error: "Too many requests" });
  });

  it("coalesces all clients to 'unknown' when not running on Vercel", async () => {
    const { rateLimit } = await import("@/lib/server/rate-limit");

    expect(await rateLimit(makeRequest("203.0.113.10"), "catalog", 2)).toBeUndefined();
    expect(await rateLimit(makeRequest("198.51.100.20"), "catalog", 2)).toBeUndefined();

    const blocked = await rateLimit(makeRequest("2001:db8::1"), "catalog", 2);
    expect(blocked?.status).toBe(429);
  });

  it("isolates valid IPs via SHA-256 hash when VERCEL=1 and falls back to 'unknown' for invalid IPs", async () => {
    process.env.VERCEL = "1";
    const { rateLimit } = await import("@/lib/server/rate-limit");

    expect(await rateLimit(makeRequest("203.0.113.10"), "catalog", 1)).toBeUndefined();
    expect(await rateLimit(makeRequest("198.51.100.20"), "catalog", 1)).toBeUndefined();
    expect(await rateLimit(makeRequest("2001:db8::1"), "catalog", 1)).toBeUndefined();

    expect((await rateLimit(makeRequest("203.0.113.10"), "catalog", 1))?.status).toBe(429);
    expect((await rateLimit(makeRequest("198.51.100.20"), "catalog", 1))?.status).toBe(429);

    expect(await rateLimit(makeRequest("invalid-ip"), "catalog", 1)).toBeUndefined();
    expect((await rateLimit(makeRequest("1.2.3.4, 5.6.7.8"), "catalog", 1))?.status).toBe(429);
  });

  it("hashes client IP with SHA-256 in the Redis key instead of storing raw IP", async () => {
    process.env.VERCEL = "1";
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    evalMock.mockResolvedValueOnce(1);

    const { rateLimit } = await import("@/lib/server/rate-limit");
    const rawIp = "203.0.113.10";
    const expectedHash = createHash("sha256").update(rawIp).digest("hex");

    expect(await rateLimit(makeRequest(rawIp), "catalog", 5)).toBeUndefined();
    expect(evalMock).toHaveBeenCalledTimes(1);
    const [, keys] = evalMock.mock.calls[0] as [string, string[], number[]];
    expect(keys[0]).toContain(`bench101:rate:catalog:${expectedHash}:`);
    expect(keys[0]).not.toContain(rawIp);
  });

  it("resets the in-memory window after 60 seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-24T00:00:00Z"));
    const { rateLimit } = await import("@/lib/server/rate-limit");
    const req = makeRequest();

    expect(await rateLimit(req, "catalog", 1)).toBeUndefined();
    expect((await rateLimit(req, "catalog", 1))?.status).toBe(429);

    vi.advanceTimersByTime(60_000);
    expect(await rateLimit(req, "catalog", 1)).toBeUndefined();
  });

  it("enforces mocked Redis counts and falls back to in-memory limiter if Redis eval throws", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    const { rateLimit } = await import("@/lib/server/rate-limit");
    const req = makeRequest();

    evalMock.mockResolvedValueOnce(5);
    expect(await rateLimit(req, "catalog", 5)).toBeUndefined();

    evalMock.mockResolvedValueOnce(6);
    const blocked = await rateLimit(req, "catalog", 5);
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Cache-Control")).toBe("no-store");
    expect(blocked?.headers.get("Retry-After")).toMatch(/^[1-9]\d*$/);

    evalMock.mockRejectedValue(new Error("Redis timeout"));
    expect(await rateLimit(req, "catalog", 1)).toBeUndefined();
    expect((await rateLimit(req, "catalog", 1))?.status).toBe(429);
  });
});
