import { CatalogCursorError, catalogCursorRejected } from "@/lib/server/catalog-cursor";
import { z } from "zod";
import { catalogListQuerySchema, getCatalogSummary, getModelDetail, listCatalogModels } from "@/lib/server/catalog";
import { getLibrary, libraryName } from "@/lib/server/library/publications";
import { allowedProtocols } from "@/lib/server/services/evidence-contract";
import { getRecommendationEvidence } from "@/lib/server/services/evidence";
import { authorized, serviceUnavailable } from "@/lib/server/services/transport";
import { protocolSlug, slug, validate } from "@/lib/server/validate";

const query = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("summary") }),
  z.strictObject({ operation: z.literal("library"), library: libraryName }),
  z.strictObject({ operation: z.literal("detail"), slug }),
  z.strictObject({ operation: z.literal("list"), query: catalogListQuerySchema }),
  z.strictObject({
    operation: z.literal("evidence"),
    models: z.array(slug).min(2).max(12),
    protocol: protocolSlug.pipe(z.enum(allowedProtocols)).optional(),
  }),
]);
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const web = authorized(request, process.env.BENCH_WEB_CATALOG_TOKEN);
  const recommendations = authorized(request, process.env.BENCH_RECOMMENDATIONS_CATALOG_TOKEN);
  if (process.env.BENCH_SERVICE !== "catalog" || (!web && !recommendations)) {
    return new Response(null, { status: 404, headers: noStore });
  }
  const parsed = await validate(query, request);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;
  if (input.operation === "evidence" ? !recommendations : !web) {
    return new Response(null, { status: 403, headers: noStore });
  }
  try {
    if (input.operation === "library") return Response.json(await getLibrary(input.library), { headers: noStore });
    if (!process.env.CATALOG_PUBLICATION_ID?.trim() &&
        process.env.CATALOG_SNAPSHOT_LIST !== "1") return serviceUnavailable();
    const data = await (
      input.operation === "evidence" ? getRecommendationEvidence(input.models, input.protocol)
        : input.operation === "summary" ? getCatalogSummary()
          : input.operation === "detail" ? getModelDetail(input.slug)
            : listCatalogModels(input.query)
    );
    return Response.json(data, { headers: noStore });
  } catch (error) {
    if (error instanceof CatalogCursorError) return catalogCursorRejected();
    return serviceUnavailable();
  }
}
