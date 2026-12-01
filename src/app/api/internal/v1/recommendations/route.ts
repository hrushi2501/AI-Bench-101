import { recommend } from "@/lib/server/services/recommendations";
import { authorized } from "@/lib/server/services/transport";

export function POST(request: Request) {
  if (process.env.BENCH_SERVICE !== "recommendations" ||
      !authorized(request, process.env.BENCH_WEB_RECOMMENDATIONS_TOKEN)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return recommend(request);
}
