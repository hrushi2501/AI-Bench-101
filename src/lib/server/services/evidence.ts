import "server-only";
import { and, desc, inArray, eq } from "drizzle-orm";
// One statement pins the pointer, shortlist and observations to one MVCC snapshot.
// eslint-disable-next-line no-restricted-imports
import { sql } from "drizzle-orm";
import { benchmarkResults, evaluationProtocols, evalRuns, metrics, modelVersions, publicModelsCatalog, sourceSnapshots } from "../../../../drizzle/schema";
import { getDatabase } from "@/lib/server/db";

import { allowedProtocols, evidencePacket } from "./evidence-contract";

async function getSnapshotEvidence(models: string[], protocol?: string) {
  const shortlist = sql.join(models.map((model) => sql`${model}`), sql`, `);
  const targetProtocols = protocol ? [protocol] : [...allowedProtocols];
  const protocolFilter = sql.join(targetProtocols.map((item) => sql`${item}`), sql`, `);
  const [packet] = await getDatabase().execute(sql`
    WITH candidates AS (
      SELECT model_slug AS slug, model_name AS name, version_slug AS version,
             lifecycle_status AS lifecycle
      FROM bench_publication.active_models
      WHERE model_slug IN (${shortlist})
      ORDER BY model_slug
    ), observations AS (
      SELECT r.result_id AS id, r.model_version_slug AS version, r.protocol_slug AS protocol,
             r.metric_slug AS metric, r.metric_value::text AS value, r.unit,
             r.higher_is_better AS higher, to_char(r.evaluated_at, 'YYYY-MM-DD') AS date,
             r.snapshot_id AS snapshot, r.source_url AS source, r.attribution_text AS attribution
      FROM bench_publication.active_results r
      JOIN candidates c ON c.version = r.model_version_slug AND c.lifecycle = 'active'
      WHERE r.is_primary AND r.protocol_slug IN (${protocolFilter})
      ORDER BY r.evaluated_at DESC, r.result_id
      LIMIT 288
    )
    SELECT release_id::text || ':' || generation::text AS "publicationId",
           COALESCE((SELECT jsonb_agg(c ORDER BY c.slug) FROM candidates c), '[]'::jsonb) AS candidates,
           COALESCE((SELECT jsonb_agg(o ORDER BY o.date DESC, o.id) FROM observations o), '[]'::jsonb) AS rows
    FROM bench_publication.active
    WHERE singleton AND release_id IS NOT NULL
  `);
  return evidencePacket.parse(packet);
}

export async function getRecommendationEvidence(models: string[], protocol?: string) {
  if (process.env.CATALOG_SNAPSHOT_LIST === "1") return getSnapshotEvidence(models, protocol);
  const publicationId = process.env.CATALOG_PUBLICATION_ID?.trim();
  if (!publicationId) throw new Error("Catalog unavailable");
  const db = getDatabase();
  const targetProtocols = protocol ? [protocol] : [...allowedProtocols];
  const candidates = await db.select({
    slug: publicModelsCatalog.modelSlug,
    name: publicModelsCatalog.modelName,
    version: publicModelsCatalog.versionSlug,
    lifecycle: publicModelsCatalog.lifecycleStatus,
  }).from(publicModelsCatalog).where(inArray(publicModelsCatalog.modelSlug, models));
  const active = candidates.filter((model) => model.lifecycle === "active");
  const rows = active.length ? await db.select({
    id: benchmarkResults.id,
    version: modelVersions.slug,
    protocol: evaluationProtocols.slug,
    metric: metrics.slug,
    value: benchmarkResults.metricValue,
    unit: metrics.unit,
    higher: metrics.higherIsBetter,
    date: evalRuns.evaluatedAt,
    snapshot: sourceSnapshots.id,
    source: sourceSnapshots.sourceUrl,
    attribution: sourceSnapshots.attributionText,
  }).from(benchmarkResults)
    .innerJoin(evalRuns, eq(benchmarkResults.evalRunId, evalRuns.id))
    .innerJoin(modelVersions, eq(evalRuns.modelVersionId, modelVersions.id))
    .innerJoin(evaluationProtocols, eq(evalRuns.protocolId, evaluationProtocols.id))
    .innerJoin(metrics, eq(benchmarkResults.metricId, metrics.id))
    .innerJoin(sourceSnapshots, eq(evalRuns.snapshotId, sourceSnapshots.id))
    .where(and(
      inArray(modelVersions.slug, active.map((model) => model.version)),
      inArray(evaluationProtocols.slug, targetProtocols),
      eq(benchmarkResults.isPrimary, true),
      eq(benchmarkResults.isMissing, false),
      eq(sourceSnapshots.redistributionAllowed, true),
    )).orderBy(desc(evalRuns.evaluatedAt), benchmarkResults.id).limit(288) : [];
  return { publicationId, candidates, rows };
}
