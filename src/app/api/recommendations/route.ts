import { rateLimit } from "@/lib/server/rate-limit";
import { recommend } from "@/lib/server/services/recommendations";
import { serviceFetch, serviceUnavailable } from "@/lib/server/services/transport";

export async function POST(request: Request) {
  if (process.env.BENCH_SERVICE && process.env.BENCH_SERVICE !== "web") return new Response(null, { status: 404 });
  const limited = await rateLimit(request, "recommendations", 5);
  if (limited) return limited;
  if (process.env.BENCH_SERVICE !== "web") return recommend(request);
  try {
    const response = await serviceFetch("recommendations", "/api/internal/v1/recommendations", request.body, request.signal);
    if (!response.headers.get("content-type")?.startsWith("application/json")) return serviceUnavailable();
    return new Response(response.body, {
      status: response.status,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    });
  } catch {
    return serviceUnavailable();
  }
}
