import { CatalogCursorError, catalogCursorRejected } from "@/lib/server/catalog-cursor";
import { publicCatalogCacheControl } from "@/lib/server/cache";
import { catalogListQuerySchema, listCatalogModels } from "@/lib/server/catalog";
import { rateLimit } from "@/lib/server/rate-limit";
import { validate } from "@/lib/server/validate";

const noStore = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  if (process.env.BENCH_SERVICE && process.env.BENCH_SERVICE !== "web") return new Response(null, { status: 404 });
  const throttled = await rateLimit(request, "catalog");
  if (throttled) return throttled;

  const query = await validate(catalogListQuerySchema, new URL(request.url).searchParams);
  if (!query.ok) return query.response;

  const publicationId = process.env.CATALOG_PUBLICATION_ID?.trim();
  if (process.env.BENCH_SERVICE !== "web" && !publicationId && process.env.CATALOG_SNAPSHOT_LIST !== "1") {
    return Response.json({ error: "Catalog unavailable" }, { status: 503, headers: noStore });
  }

  try {
    const { models, nextCursor, cacheState } = await listCatalogModels(query.data);
    return Response.json(
      { models, nextCursor },
      { headers: {
        "Cache-Control": cacheState || query.data.q || query.data.cursor || process.env.CATALOG_SNAPSHOT_LIST === "1"
          ? "no-store" : publicCatalogCacheControl,
        ...(cacheState ? { "X-Bench-Catalog-Cache": cacheState } : {}),
      } },
    );
  } catch (error) {
    if (error instanceof CatalogCursorError) return catalogCursorRejected();
    return Response.json({ error: "Catalog unavailable" }, { status: 503, headers: noStore });
  }
}
