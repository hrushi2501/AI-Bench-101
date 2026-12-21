import "server-only";
import { Redis } from "@upstash/redis";

let cache: Redis | undefined;

export function getCache() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return cache ??= new Redis({ url, token, retry: false, signal: () => AbortSignal.timeout(350) });
}

export const publicCatalogCacheControl = "public, s-maxage=300, stale-while-revalidate=3600";

export function publicationCacheKey(publicationId: string, resource: string) {
  return `bench101:publication:${publicationId}:${resource}`;
}

type CacheResult<T> = { value: T; state: "HIT" | "MISS" | "BYPASS" };
const pending = new Map<string, Promise<CacheResult<unknown>>>();

export async function cachedQueryWithStatus<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<CacheResult<T>> {
  const existing = pending.get(key);
  if (existing) return existing as Promise<CacheResult<T>>;
  const load = async () => {
    const redis = getCache();
    const hit = await redis?.get<{ value: T }>(key).catch(() => null);
    if (hit) return { value: hit.value, state: "HIT" } as const;
    const value = await fn();
    await redis?.set(key, { value }, { ex: ttlSec }).catch(() => undefined);
    return { value, state: redis ? "MISS" : "BYPASS" } as const;
  };
  const result = load().finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
}

export async function cachedQuery<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
  return (await cachedQueryWithStatus(key, ttlSec, fn)).value;
}
