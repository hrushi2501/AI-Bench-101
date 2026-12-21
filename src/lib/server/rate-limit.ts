import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getCache } from "./cache";

const windowSeconds = 60;
const localLimit = 4096;
const localCounts = new Map<string, number>();
let localWindow: number | undefined;

// Increment and expire in one operation, even under concurrent requests.
const fixedWindow = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return count
`;

function isStagingLoad(request: Request) {
  const configured = process.env.BENCH_STAGING_LOAD_TOKEN;
  const supplied = request.headers.get("x-bench-staging-load");
  if (process.env.BENCH_DEPLOY_ENV !== "staging" || !configured || !supplied) return false;
  const expected = Buffer.from(configured);
  const actual = Buffer.from(supplied);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function rateLimit(request: Request, routeGroup: string, maxRequests = 60) {
  const address = process.env.VERCEL === "1"
    ? request.headers.get("x-vercel-forwarded-for")?.trim()
    : undefined;
  const ip = address && isIP(address) ? createHash("sha256").update(address).digest("hex") : "unknown";
  const stagingLoad = isStagingLoad(request);
  const limit = stagingLoad ? (routeGroup === "catalog" ? 1500 : 120) : maxRequests;
  const now = Math.floor(Date.now() / 1000);
  const window = Math.floor(now / windowSeconds);
  const retryAfter = windowSeconds - now % windowSeconds;
  const key = `bench101:rate:${routeGroup}:${stagingLoad ? "staging-load" : ip}`;
  const count = await getCache()?.eval<number[], number>(fixedWindow, [`${key}:${window}`], [windowSeconds])
    .catch(() => undefined);

  let requests = count;
  if (requests === undefined) {
    // shortcut: process-local during an outage, use the hosting edge for a global backstop.
    if (localWindow !== window) {
      localCounts.clear();
      localWindow = window;
    }
    const existing = localCounts.get(key);
    requests = existing === undefined && localCounts.size >= localLimit ? limit + 1 : (existing ?? 0) + 1;
    if (requests <= limit) localCounts.set(key, requests);
  }
  if (requests > limit) {
    return Response.json({ error: "Too many requests" }, {
      status: 429,
      headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" },
    });
  }
}
