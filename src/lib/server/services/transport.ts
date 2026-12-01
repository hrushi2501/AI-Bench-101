import "server-only";
import { timingSafeEqual } from "node:crypto";

import { CatalogCursorError } from "@/lib/server/catalog-cursor";

type Service = "catalog" | "recommendations";

export function authorized(request: Request, token: string | undefined) {
  const header = request.headers.get("authorization");
  if (!token || !header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function serviceUnavailable() {
  return Response.json({ error: "Service temporarily unavailable." }, {
    status: 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function serviceFetch(
  service: Service,
  path: string,
  body: string | ReadableStream<Uint8Array> | null,
  signal?: AbortSignal,
) {
  const origin = service === "catalog" ? process.env.BENCH_CATALOG_URL : process.env.BENCH_RECOMMENDATIONS_URL;
  const token = service === "recommendations" ? process.env.BENCH_WEB_RECOMMENDATIONS_TOKEN
    : process.env.BENCH_SERVICE === "recommendations" ? process.env.BENCH_RECOMMENDATIONS_CATALOG_TOKEN
      : process.env.BENCH_WEB_CATALOG_TOKEN;
  if (!origin || !token) throw new Error("Service connection is unconfigured");
  const target = new URL(path, origin);
  if (target.protocol !== "https:" && !(target.protocol === "http:" && target.hostname === "127.0.0.1")) {
    throw new Error("Invalid service URL");
  }
  const timeout = AbortSignal.timeout(service === "catalog" ? 800 : 5000);
  const options: RequestInit & { duplex?: "half" } = {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body,
    redirect: "error",
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  if (body instanceof ReadableStream) options.duplex = "half";
  return fetch(target, options);
}

export async function callService<T>(service: Service, path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await serviceFetch(service, path, JSON.stringify(body), signal);
  if (service === "catalog" && response.status === 409) throw new CatalogCursorError();
  if (!response.ok) throw new Error("Service request failed");
  return response.json() as Promise<T>;
}
