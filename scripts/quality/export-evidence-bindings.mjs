import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import postgres from "postgres";

export function observationKeyForRow(row) {
  if (row.protocol_slug === "protocol:systemonebench:text:hosted") {
    return `obs:systemonebench:${row.model_version_slug}:all`;
  }
  if (row.protocol_slug.startsWith("protocol:systemonebench:text:hosted:")) {
    const slice = row.protocol_slug.slice("protocol:systemonebench:text:hosted:".length);
    return `obs:systemonebench:${row.model_version_slug}:${slice}`;
  }
  return `obs:${row.benchmark_version_slug}:${row.model_version_slug}:${row.protocol_slug}:${row.metric_slug}`;
}

export function buildBindingsFromRows(publicationId, rows) {
  const bindings = {};
  for (const row of rows) {
    const key = observationKeyForRow(row);
    if (Object.hasOwn(bindings, key)) {
      throw new Error(`Duplicate/ambiguous observation key in publication ${publicationId}: ${key}`);
    }
    bindings[key] = row.result_id;
  }
  return { publicationId, bindings };
}

export async function exportEvidenceBindings({ databaseUrl, expectedPublicationId }) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  if (!expectedPublicationId) throw new Error("BENCH_PUBLICATION_ID is required");

  const sql = postgres(databaseUrl, { prepare: false, max: 1, connect_timeout: 10 });
  try {
    const active = await sql`
      SELECT release_id::text || ':' || generation::text AS publication_id
      FROM bench_publication.active
      WHERE singleton AND release_id IS NOT NULL
    `;
    if (active.length !== 1) {
      throw new Error("No active publication found in bench_publication.active");
    }
    const activePublicationId = active[0].publication_id;
    if (activePublicationId !== expectedPublicationId) {
      throw new Error(
        `Active publication ${activePublicationId} does not match expected ${expectedPublicationId}`,
      );
    }

    const rows = await sql`
      SELECT result_id::text AS result_id,
             benchmark_version_slug,
             protocol_slug,
             model_version_slug,
             metric_slug
      FROM bench_publication.active_results
      WHERE is_primary
      ORDER BY model_version_slug, protocol_slug, metric_slug, result_id
    `;
    return buildBindingsFromRows(activePublicationId, rows);
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outPath = process.argv[2];
  const payload = await exportEvidenceBindings({
    databaseUrl: process.env.DATABASE_URL,
    expectedPublicationId: process.env.BENCH_PUBLICATION_ID,
  });
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (outPath) writeFileSync(outPath, text, "utf8");
  else process.stdout.write(text);
}
