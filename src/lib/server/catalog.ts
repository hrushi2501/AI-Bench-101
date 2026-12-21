import "server-only";
import { and, asc, count, desc, eq, gt, inArray, ilike, or, type SQL } from "drizzle-orm";
// The catalog reader invokes a reviewed SQL function for generation-bound alias search.
// eslint-disable-next-line no-restricted-imports
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  activeCatalogModels,
  activeCatalogResults,
  activePublication,
  benchmarkResults,
  benchmarks,
  benchmarkVersions,
  evalRuns,
  evaluationProtocols,
  metrics,
  modelVersions,
  publicLeaderboardResults,
  publicModelsCatalog,
  sourceSnapshots,
  taskFitEvidence,
  taskFitSummaries,
} from "../../../drizzle/schema";
import { cachedQuery, cachedQueryWithStatus, getCache, publicationCacheKey } from "@/lib/server/cache";
import { callService } from "@/lib/server/services/transport";
import { getDatabase } from "@/lib/server/db";
import { CatalogCursorError, decodeCatalogCursor, encodeCatalogCursor } from "@/lib/server/catalog-cursor";
import { modelCursor, pageLimit, slug } from "@/lib/server/validate";

export const ACCESS_TYPES = ["api_closed", "open_weights", "hybrid"] as const;
export const LOCAL_16GB_TIERS = ["ideal_16gb", "borderline_16gb", "exceeds_16gb"] as const;
export const LIFECYCLE_STATUSES = ["active", "deprecated", "shut_down"] as const;
export const DEFAULT_CATALOG_LIMIT = 20;

export const catalogListQuerySchema = z.strictObject({
  limit: pageLimit.optional(),
  cursor: z.union([modelCursor, z.string().max(360).regex(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/)]).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  modality: slug.optional(),
  provider: slug.optional(),
  access: z.enum(ACCESS_TYPES).optional(),
  local16gb: z.enum(LOCAL_16GB_TIERS).optional(),
});

export type CatalogListQuery = z.infer<typeof catalogListQuerySchema>;
export type AccessType = (typeof ACCESS_TYPES)[number];
export type Local16gbTier = (typeof LOCAL_16GB_TIERS)[number];
export type LifecycleStatus = (typeof LIFECYCLE_STATUSES)[number];
export type ProvenanceTier = "standardized_harness" | "third_party_leaderboard" | "self_reported";
export type ConfidenceLevel = "high" | "medium" | "low" | "insufficient";
export type EvidenceRole = "strength" | "tradeoff" | "limit";

const MODALITY_META: Record<string, { label: string; order: number }> = {
  llms: { label: "LLMs", order: 10 },
  coding: { label: "Coding", order: 20 },
  decision_models: { label: "Decision Models", order: 30 },
  agents: { label: "Agents", order: 40 },
  image_generation: { label: "Image Generation", order: 50 },
  video_generation: { label: "Video Generation", order: 60 },
  vision_multimodal: { label: "Vision & Multimodal", order: 70 },
  audio: { label: "Audio", order: 80 },
  embeddings_rerankers: { label: "Embeddings & Rerankers", order: 90 },
  predictive_models: { label: "Predictive Models", order: 100 },
  skills: { label: "Skills", order: 110 },
  harnesses: { label: "Harnesses", order: 120 },
  traditional_cv: { label: "Traditional Computer Vision", order: 130 },
  "3d_spatial": { label: "3D & Spatial Models", order: 140 },
};

const BENCHMARK_LABELS: Record<string, string> = {
  "epoch-eci": "Epoch Capabilities Index",
  "lmarena-text": "LMArena Text Arena",
  livebench: "LiveBench",
  "terminal-bench": "Terminal-Bench",
  bfcl: "Berkeley Function Calling Leaderboard (BFCL)",
  mteb: "MTEB / MMTEB",
};

const BENCHMARK_VERSION_LABELS: Record<string, string> = {
  "epoch-eci-2026-11": "2026-11 (Beta-IRT)",
  "lmarena-text-2026-11": "2026-11",
  "lmarena-agent-capability-2026-11": "Agent Capability (2026-11)",
  "livebench-2-0-2026-11-06": "2.0 (2026-11-06)",
  "livebench-1-0-2026-06-25": "1.0 (Frozen 2026-06-25)",
  "terminal-bench-4-1": "4.1.0",
  "terminal-bench-2-1": "2.1",
  "bfcl-v4-2026-04": "BFCL v4 (2026-04)",
  "mteb-eng-v2": "MTEB(eng, v2)",
};

const METRIC_LABELS: Record<string, string> = {
  accuracy_pct: "Accuracy",
  pass_at_1: "Pass@1",
  pass_at_2: "Pass@2",
  pass_pow_k: "Pass^k (Consistency)",
  resolved_pct: "Issue Resolved Rate",
  elo_rating: "Bradley-Terry Elo",
  ndcg_at_10: "NDCG@10",
  wer_pct: "Word Error Rate (WER)",
  cost_per_task_usd: "Mean Cost per Task",
  cost_per_successful_task_usd: "Cost per Successful Task",
  ttft_ms: "Time to First Token (TTFT)",
  ttfat_ms: "Time to First Answer Token (TTFAT)",
  tps: "Output Throughput",
  wall_clock_sec: "Wall-Clock Time per Task",
  peak_ram_mb: "Peak System RAM (RSS)",
  skill_lift_pp: "Skill Lift",
  epoch_eci_beta_irt_v2026_11: "Epoch Capabilities Index (Beta-IRT)",
  livebench_2_weighted_v2026_11: "LiveBench 2.0 Weighted Overall",
};

const PROTOCOL_LABELS: Record<string, string> = {
  "epoch-eci-beta-irt-2026-11": "Epoch AI Beta-IRT",
  "lmarena-text-style-control-2026-11": "LMArena Style-Controlled Overall",
  "lmarena-agent-capability-2026-11-standard": "LMArena Agent Capability",
  "livebench-2-0-highest-effort-2026-11-06": "LiveBench 2.0 Highest Effort",
  "bfcl-v4-2026-04-standard": "BFCL v4 Standard",
  "mteb-eng-v2-standard": "MTEB English v2 Standard",
};

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google DeepMind",
  xai: "xAI",
  deepseek: "DeepSeek",
  "alibaba-qwen": "Alibaba Qwen",
  meta: "Meta",
  mistral: "Mistral AI",
  microsoft: "Microsoft",
  moonshot: "Moonshot AI",
  zhipu: "Z.ai",
  baai: "BAAI",
  jina: "Jina AI",
};

export const ACCESS_TYPE_LABELS: Record<AccessType, string> = {
  api_closed: "Closed API",
  open_weights: "Open weights",
  hybrid: "Hybrid",
};

export const LIFECYCLE_STATUS_LABELS: Record<LifecycleStatus, string> = {
  active: "Active",
  deprecated: "Deprecated",
  shut_down: "Shut down",
};

export const LOCAL_16GB_TIER_LABELS: Record<Local16gbTier, string> = {
  ideal_16gb: "16 GB Ideal",
  borderline_16gb: "16 GB Borderline",
  exceeds_16gb: "Exceeds 16 GB",
};

export const PROVENANCE_TIER_LABELS: Record<ProvenanceTier, string> = {
  standardized_harness: "Standardized harness",
  third_party_leaderboard: "Third-party leaderboard",
  self_reported: "Self-reported",
};

export const CONFIDENCE_LEVEL_LABELS: Record<ConfidenceLevel, string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence",
  insufficient: "Insufficient evidence",
};

export const EVIDENCE_ROLE_LABELS: Record<EvidenceRole, string> = {
  strength: "Strength",
  tradeoff: "Trade-off",
  limit: "Limit",
};

function formatSlugFallback(value: string): string {
  return value
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function getModalityLabel(modalitySlug: string): string {
  return MODALITY_META[modalitySlug]?.label ?? formatSlugFallback(modalitySlug);
}

export function getModalityOrder(modalitySlug: string): number {
  return MODALITY_META[modalitySlug]?.order ?? 999;
}

export function getBenchmarkLabel(benchmarkSlug: string): string {
  return BENCHMARK_LABELS[benchmarkSlug] ?? formatSlugFallback(benchmarkSlug);
}

export function getBenchmarkVersionLabel(versionSlug: string): string {
  return BENCHMARK_VERSION_LABELS[versionSlug] ?? versionSlug;
}

export function getMetricLabel(metricSlug: string): string {
  return METRIC_LABELS[metricSlug] ?? formatSlugFallback(metricSlug);
}

export function getProtocolLabel(protocolSlug: string): string {
  return PROTOCOL_LABELS[protocolSlug] ?? formatSlugFallback(protocolSlug);
}

export function getProviderLabel(providerSlug: string): string {
  return PROVIDER_LABELS[providerSlug] ?? formatSlugFallback(providerSlug);
}

function toFiniteNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

export interface CatalogModelItem {
  slug: string;
  name: string;
  providerSlug: string;
  provider: string;
  modality: string;
  modalityLabel: string;
  version: string;
  accessType: AccessType;
  weightsLicense: string | null;
  weightsCommercialAllowed: boolean | null;
  lifecycleStatus: LifecycleStatus;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  totalParamsB: number | null;
  activeParamsB: number | null;
  local16gbTier: Local16gbTier | null;
}

export interface CatalogSummary {
  publishedModelCount: number;
  activeModalityCount: number;
  publicBenchmarkCount: number;
  modalities: Array<{ slug: string; label: string; modelCount: number }>;
  providers: Array<{ slug: string; name: string }>;
  benchmarks: Array<{ slug: string; label: string }>;
}

export interface PublicBenchmarkScore {
  benchmarkSlug: string;
  benchmarkLabel: string;
  benchmarkVersionSlug: string;
  benchmarkVersionLabel: string;
  protocolSlug: string;
  protocolLabel: string;
  provenanceTier: ProvenanceTier;
  metricSlug: string;
  metricLabel: string;
  unit: string;
  higherIsBetter: boolean;
  metricValue: number;
  ciLower: number | null;
  ciUpper: number | null;
  sampleSize: number | null;
  evaluatedAt: string;
  sourceSlug: string;
  attributionText: string;
}

export interface TaskFitEvidenceItem {
  resultId: string;
  evidenceRole: EvidenceRole;
  benchmarkSlug: string;
  benchmarkLabel: string;
  benchmarkVersionSlug: string;
  protocolSlug: string;
  protocolLabel: string;
  provenanceTier: ProvenanceTier;
  metricSlug: string;
  metricLabel: string;
  unit: string;
  higherIsBetter: boolean;
  metricValue: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  sampleSize: number | null;
  evaluatedAt: string;
  sourceSlug: string;
  sourceUrl: string;
  sourceVersion: string | null;
  licenseSlug: string;
  attributionText: string;
}

export interface TaskFitSummaryItem {
  id: string;
  bestSupportedSummary: string;
  tradeoffsSummary: string;
  limitsSummary: string;
  confidenceLevel: ConfidenceLevel;
  generatedAt: string;
  reviewedByHuman: boolean;
  evidence: TaskFitEvidenceItem[];
}

export interface CatalogModelDetail {
  model: CatalogModelItem;
  scores: PublicBenchmarkScore[];
  taskFitSummaries: TaskFitSummaryItem[];
}

export type CatalogLoadResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: "unavailable" };

const modelProjection = (view: typeof publicModelsCatalog | typeof activeCatalogModels) => ({
  modelSlug: view.modelSlug,
  modelName: view.modelName,
  providerSlug: view.providerSlug,
  providerName: view.providerName,
  modalitySlug: view.modalitySlug,
  accessType: view.accessType,
  weightsLicense: view.weightsLicense,
  weightsCommercialAllowed: view.weightsCommercialAllowed,
  lifecycleStatus: view.lifecycleStatus,
  versionSlug: view.versionSlug,
  contextWindow: view.contextWindow,
  maxOutputTokens: view.maxOutputTokens,
  totalParamsB: view.totalParamsB,
  activeParamsB: view.activeParamsB,
  local16gbTier: view.local16gbTier,
});
const publicModelProjection = modelProjection(publicModelsCatalog);

type PublicModelRow = {
  modelSlug: string;
  modelName: string;
  providerSlug: string;
  providerName: string;
  modalitySlug: string;
  accessType: AccessType;
  weightsLicense: string | null;
  weightsCommercialAllowed: boolean | null;
  lifecycleStatus: LifecycleStatus;
  versionSlug: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  totalParamsB: string | null;
  activeParamsB: string | null;
  local16gbTier: Local16gbTier | null;
};

function mapModelRow(row: PublicModelRow): CatalogModelItem {
  return {
    slug: row.modelSlug,
    name: row.modelName,
    providerSlug: row.providerSlug,
    provider: row.providerName,
    modality: row.modalitySlug,
    modalityLabel: getModalityLabel(row.modalitySlug),
    version: row.versionSlug,
    accessType: row.accessType,
    weightsLicense: row.weightsLicense,
    weightsCommercialAllowed: row.weightsCommercialAllowed,
    lifecycleStatus: row.lifecycleStatus,
    contextWindow: row.contextWindow,
    maxOutputTokens: row.maxOutputTokens,
    totalParamsB: toFiniteNumber(row.totalParamsB),
    activeParamsB: toFiniteNumber(row.activeParamsB),
    local16gbTier: row.local16gbTier,
  };
}

async function maybeCached<T>(resource: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
  const publicationId = process.env.CATALOG_PUBLICATION_ID?.trim();
  if (!publicationId) {
    return fn();
  }
  return cachedQuery(publicationCacheKey(publicationId, resource), ttlSec, fn);
}

export async function getCatalogSummary(): Promise<CatalogSummary> {
  if (process.env.BENCH_SERVICE === "web") {
    return callService("catalog", "/api/internal/v1/catalog", { operation: "summary" });
  }
  const db = getDatabase();
  if (process.env.CATALOG_SNAPSHOT_LIST === "1") {
    return db.transaction(async (tx) => {
      await requireActivePublication(tx);
      return loadCatalogSummary(tx, true);
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }
  return maybeCached("home:summary:v2", 300, () => loadCatalogSummary(db, false));
}

type CatalogTransaction = Parameters<Parameters<ReturnType<typeof getDatabase>["transaction"]>[0]>[0];

async function requireActivePublication(db: CatalogTransaction) {
  const [active] = await db.select({ id: activePublication.releaseId }).from(activePublication)
    .where(eq(activePublication.singleton, true));
  if (!active?.id) throw new Error("No active catalog publication");
}

async function loadCatalogSummary(db: ReturnType<typeof getDatabase> | CatalogTransaction, snapshot: boolean): Promise<CatalogSummary> {
  const models = snapshot ? activeCatalogModels : publicModelsCatalog;
  const results = snapshot ? activeCatalogResults : publicLeaderboardResults;
  const [modelRows, benchmarkRows] = await Promise.all([
    db
      .select({
        modelCount: count(),
        modalitySlug: models.modalitySlug,
        providerSlug: models.providerSlug,
        providerName: models.providerName,
      })
      .from(models)
      .groupBy(models.modalitySlug, models.providerSlug, models.providerName),
    db
      .select({
        benchmarkSlug: results.benchmarkSlug,
      })
      .from(results)
      .groupBy(results.benchmarkSlug),
  ]);

  const modalityCounts = new Map<string, number>();
  const providerMap = new Map<string, string>();
  let publishedModelCount = 0;

  for (const row of modelRows) {
    publishedModelCount += row.modelCount;
    modalityCounts.set(row.modalitySlug, (modalityCounts.get(row.modalitySlug) ?? 0) + row.modelCount);
    if (!providerMap.has(row.providerSlug)) {
      providerMap.set(row.providerSlug, row.providerName);
    }
  }

  const benchmarkSlugs = new Set<string>();
  for (const row of benchmarkRows) {
    benchmarkSlugs.add(row.benchmarkSlug);
  }

  const modalities = Array.from(modalityCounts.entries())
    .map(([modalitySlug, modelCount]) => ({
      slug: modalitySlug,
      label: getModalityLabel(modalitySlug),
      modelCount,
    }))
    .sort((a, b) => {
      const orderDiff = getModalityOrder(a.slug) - getModalityOrder(b.slug);
      return orderDiff !== 0 ? orderDiff : a.label.localeCompare(b.label);
    });

  const providers = Array.from(providerMap.entries())
    .map(([providerSlug, name]) => ({ slug: providerSlug, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const publicBenchmarks = Array.from(benchmarkSlugs)
    .map((benchmarkSlug) => ({
      slug: benchmarkSlug,
      label: getBenchmarkLabel(benchmarkSlug),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    publishedModelCount,
    activeModalityCount: modalities.length,
    publicBenchmarkCount: publicBenchmarks.length,
    modalities,
    providers,
    benchmarks: publicBenchmarks,
  };
}

async function listSnapshotModels(params: CatalogListQuery) {
  const secret = process.env.CATALOG_CURSOR_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error("Catalog cursor signing is unconfigured");
  const { cursor, q, modality, provider, access, local16gb, limit = DEFAULT_CATALOG_LIMIT } = params;
  const db = getDatabase();
  const [publication] = await db.execute<{ id: string; generation: string }>(sql`
    SELECT release_id AS id, generation::text FROM bench_publication.active
    WHERE singleton AND release_id IS NOT NULL
  `);
  if (!publication) throw new Error("No active catalog publication");
  const scope = JSON.stringify([publication.id, publication.generation, q?.toLowerCase(), modality, provider, access, local16gb, limit]);
  const after = cursor ? decodeCatalogCursor(cursor, scope, secret) : null;
  const load = () => db.execute<PublicModelRow>(sql`
    SELECT model_slug AS "modelSlug", model_name AS "modelName",
           provider_slug AS "providerSlug", provider_name AS "providerName",
           modality_slug AS "modalitySlug", access_type AS "accessType",
           weights_license AS "weightsLicense", weights_commercial_allowed AS "weightsCommercialAllowed",
           lifecycle_status AS "lifecycleStatus", version_slug AS "versionSlug",
           context_window AS "contextWindow", max_output_tokens AS "maxOutputTokens",
           total_params_b AS "totalParamsB", active_params_b AS "activeParamsB",
           local_16gb_tier AS "local16gbTier"
    FROM bench_publication.search_models(
      ${publication.generation}::bigint, ${q ?? null}, ${after}, ${limit + 1},
      ${modality ?? null}, ${provider ?? null}, ${access ?? null}, ${local16gb ?? null}
    )
    ORDER BY model_slug
  `).then((rows) => Array.from(rows)).catch((error: unknown) => {
    if (cursor && error instanceof Error &&
        (error.cause as { code?: string } | undefined)?.code === "40001") {
      throw new CatalogCursorError();
    }
    throw error;
  });
  const { value: rows, state: cacheState } = !cursor && !q && !modality && !provider && !access && !local16gb && limit === DEFAULT_CATALOG_LIMIT
    ? await cachedQueryWithStatus(publicationCacheKey(`${publication.id}:${publication.generation}`, "models:snapshot:v1"), 300, load)
    : { value: await load(), state: "BYPASS" as const };
  const models = rows.slice(0, limit).map(mapModelRow);
  const last = models.at(-1);
  return { models, cacheState, nextCursor: rows.length > limit && last ? encodeCatalogCursor(scope, last.slug, secret) : null };
}

export async function listCatalogModels(
  params: CatalogListQuery,
): Promise<{ models: CatalogModelItem[]; nextCursor: string | null; cacheState?: "HIT" | "MISS" | "BYPASS" }> {
  if (process.env.BENCH_SERVICE === "web") {
    const query = { ...params, limit: params.limit?.toString() };
    return callService("catalog", "/api/internal/v1/catalog", { operation: "list", query });
  }
  if (process.env.CATALOG_SNAPSHOT_LIST === "1") return listSnapshotModels(params);
  if (params.cursor && !modelCursor.safeParse(params.cursor).success) throw new CatalogCursorError();
  const limit = params.limit ?? DEFAULT_CATALOG_LIMIT;
  const { cursor, modality, provider, access, local16gb, q } = params;

  const isDefaultFirstPage =
    q === undefined &&
    cursor === undefined &&
    limit === DEFAULT_CATALOG_LIMIT &&
    modality === undefined &&
    provider === undefined &&
    access === undefined &&
    local16gb === undefined;

  const loadRows = async () => {
    const db = getDatabase();
    const conditions: SQL[] = [];
    if (q !== undefined) {
      const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
      const match = or(ilike(publicModelsCatalog.modelName, pattern), ilike(publicModelsCatalog.modelSlug, pattern));
      if (match) conditions.push(match);
    }
    if (cursor !== undefined) conditions.push(gt(publicModelsCatalog.modelSlug, cursor));
    if (modality !== undefined) conditions.push(eq(publicModelsCatalog.modalitySlug, modality));
    if (provider !== undefined) conditions.push(eq(publicModelsCatalog.providerSlug, provider));
    if (access !== undefined) conditions.push(eq(publicModelsCatalog.accessType, access));
    if (local16gb !== undefined) conditions.push(eq(publicModelsCatalog.local16gbTier, local16gb));

    return db
      .select(publicModelProjection)
      .from(publicModelsCatalog)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(publicModelsCatalog.modelSlug))
      .limit(limit + 1);
  };

  const rows = isDefaultFirstPage
    ? await maybeCached("models:first:v2", 300, loadRows)
    : await loadRows();

  const hasMore = rows.length > limit;
  const models = rows.slice(0, limit).map(mapModelRow);
  const nextCursor = hasMore ? (models.at(-1)?.slug ?? null) : null;

  return { models, nextCursor };
}

export async function getModelDetail(modelSlug: string): Promise<CatalogModelDetail | null> {
  const parsed = slug.safeParse(modelSlug);
  if (!parsed.success) return null;
  if (process.env.BENCH_SERVICE === "web") {
    return callService("catalog", "/api/internal/v1/catalog", { operation: "detail", slug: parsed.data });
  }

  const db = getDatabase();
  if (process.env.CATALOG_SNAPSHOT_LIST === "1") {
    return db.transaction(async (tx) => {
      await requireActivePublication(tx);
      return loadModelDetail(tx, parsed.data, true);
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }

  const publicationId = process.env.CATALOG_PUBLICATION_ID?.trim();
  const cacheKey = publicationId
    ? publicationCacheKey(publicationId, `model:detail:v1:${parsed.data}`)
    : null;
  const redis = cacheKey ? getCache() : null;

  if (cacheKey && redis) {
    const hit = await redis.get<{ value: CatalogModelDetail }>(cacheKey).catch(() => null);
    if (hit?.value) {
      return hit.value;
    }
  }

  const detail = await loadModelDetail(db, parsed.data, false);
  if (detail && cacheKey && redis) {
    await redis.set(cacheKey, { value: detail }, { ex: 300 }).catch(() => undefined);
  }
  return detail;
}

type SnapshotSummary = Omit<TaskFitSummaryItem, "evidence"> & {
  evidence: Omit<TaskFitEvidenceItem, "benchmarkLabel" | "protocolLabel" | "metricLabel">[];
};

async function loadSnapshotSummaries(db: ReturnType<typeof getDatabase> | CatalogTransaction, modelSlug: string): Promise<TaskFitSummaryItem[]> {
  const rows = await db.execute<{ summary: SnapshotSummary }>(sql`
    SELECT summary FROM bench_publication.active_summaries
    WHERE model_slug = ${modelSlug}
    ORDER BY generated_at DESC, summary_id
    LIMIT 20
  `);
  return rows.map(({ summary }) => ({
    ...summary,
    evidence: summary.evidence.map((row) => ({
      ...row,
      benchmarkLabel: getBenchmarkLabel(row.benchmarkSlug),
      protocolLabel: getProtocolLabel(row.protocolSlug),
      metricLabel: getMetricLabel(row.metricSlug),
    })),
  }));
}

async function loadModelDetail(
  db: ReturnType<typeof getDatabase> | CatalogTransaction,
  modelSlug: string,
  snapshot: boolean,
): Promise<CatalogModelDetail | null> {
  const models = snapshot ? activeCatalogModels : publicModelsCatalog;
  const results = snapshot ? activeCatalogResults : publicLeaderboardResults;
  const modelRows = await db
    .select(modelProjection(models))
    .from(models)
    .where(eq(models.modelSlug, modelSlug))
    .limit(1);

  const modelRow = modelRows[0];
  if (!modelRow) {
    return null;
  }

  const model = mapModelRow(modelRow);

  const [scoreRows, summaryRows] = await Promise.all([
    db
      .select({
        benchmarkSlug: results.benchmarkSlug,
        benchmarkVersionSlug: results.benchmarkVersionSlug,
        protocolSlug: results.protocolSlug,
        provenanceTier: results.provenanceTier,
        metricSlug: results.metricSlug,
        unit: results.unit,
        higherIsBetter: results.higherIsBetter,
        metricValue: results.metricValue,
        ciLower: results.ciLower,
        ciUpper: results.ciUpper,
        sampleSize: results.sampleSize,
        evaluatedAt: results.evaluatedAt,
        sourceSlug: results.sourceSlug,
        attributionText: results.attributionText,
      })
      .from(results)
      .where(eq(results.modelVersionSlug, model.version))
      .orderBy(asc(results.benchmarkSlug), desc(results.evaluatedAt))
      .limit(200),
    snapshot ? Promise.resolve([]) : db
      .select({
        id: taskFitSummaries.id,
        bestSupportedSummary: taskFitSummaries.bestSupportedSummary,
        tradeoffsSummary: taskFitSummaries.tradeoffsSummary,
        limitsSummary: taskFitSummaries.limitsSummary,
        confidenceLevel: taskFitSummaries.confidenceLevel,
        generatedAt: taskFitSummaries.generatedAt,
        reviewedByHuman: taskFitSummaries.reviewedByHuman,
      })
      .from(taskFitSummaries)
      .innerJoin(modelVersions, eq(taskFitSummaries.modelVersionId, modelVersions.id))
      .where(eq(modelVersions.slug, model.version))
      .orderBy(desc(taskFitSummaries.generatedAt))
      .limit(20),
  ]);

  const scores: PublicBenchmarkScore[] = [];
  for (const row of scoreRows) {
    const metricValue = toFiniteNumber(row.metricValue);
    if (metricValue === null) continue;
    scores.push({
      benchmarkSlug: row.benchmarkSlug,
      benchmarkLabel: getBenchmarkLabel(row.benchmarkSlug),
      benchmarkVersionSlug: row.benchmarkVersionSlug,
      benchmarkVersionLabel: getBenchmarkVersionLabel(row.benchmarkVersionSlug),
      protocolSlug: row.protocolSlug,
      protocolLabel: getProtocolLabel(row.protocolSlug),
      provenanceTier: row.provenanceTier,
      metricSlug: row.metricSlug,
      metricLabel: getMetricLabel(row.metricSlug),
      unit: row.unit,
      higherIsBetter: row.higherIsBetter,
      metricValue,
      ciLower: toFiniteNumber(row.ciLower),
      ciUpper: toFiniteNumber(row.ciUpper),
      sampleSize: row.sampleSize,
      evaluatedAt: row.evaluatedAt,
      sourceSlug: row.sourceSlug,
      attributionText: row.attributionText,
    });
  }

  const summaryIds = summaryRows.map((row) => row.id);
  const evidenceBySummaryId = new Map<string, TaskFitEvidenceItem[]>();

  if (summaryIds.length > 0) {
    const evidenceRows = await db
      .select({
        summaryId: taskFitEvidence.summaryId,
        resultId: taskFitEvidence.resultId,
        evidenceRole: taskFitEvidence.evidenceRole,
        benchmarkSlug: benchmarks.slug,
        benchmarkVersionSlug: benchmarkVersions.slug,
        protocolSlug: evaluationProtocols.slug,
        provenanceTier: evaluationProtocols.provenanceTier,
        metricSlug: metrics.slug,
        unit: metrics.unit,
        higherIsBetter: metrics.higherIsBetter,
        metricValue: benchmarkResults.metricValue,
        ciLower: benchmarkResults.ciLower,
        ciUpper: benchmarkResults.ciUpper,
        sampleSize: benchmarkResults.sampleSize,
        evaluatedAt: evalRuns.evaluatedAt,
        sourceSlug: sourceSnapshots.sourceSlug,
        sourceUrl: sourceSnapshots.sourceUrl,
        sourceVersion: sourceSnapshots.sourceVersion,
        licenseSlug: sourceSnapshots.licenseSlug,
        attributionText: sourceSnapshots.attributionText,
      })
      .from(taskFitEvidence)
      .innerJoin(benchmarkResults, eq(taskFitEvidence.resultId, benchmarkResults.id))
      .innerJoin(evalRuns, eq(benchmarkResults.evalRunId, evalRuns.id))
      .innerJoin(evaluationProtocols, eq(evalRuns.protocolId, evaluationProtocols.id))
      .innerJoin(benchmarkVersions, eq(evaluationProtocols.benchmarkVersionId, benchmarkVersions.id))
      .innerJoin(benchmarks, eq(benchmarkVersions.benchmarkId, benchmarks.id))
      .innerJoin(metrics, eq(benchmarkResults.metricId, metrics.id))
      .innerJoin(sourceSnapshots, eq(evalRuns.snapshotId, sourceSnapshots.id))
      .where(inArray(taskFitEvidence.summaryId, summaryIds))
      .orderBy(asc(taskFitEvidence.evidenceRole), asc(benchmarks.slug))
      .limit(100);

    for (const row of evidenceRows) {
      const existing = evidenceBySummaryId.get(row.summaryId) ?? [];
      existing.push({
        resultId: row.resultId,
        evidenceRole: row.evidenceRole,
        benchmarkSlug: row.benchmarkSlug,
        benchmarkLabel: getBenchmarkLabel(row.benchmarkSlug),
        benchmarkVersionSlug: row.benchmarkVersionSlug,
        protocolSlug: row.protocolSlug,
        protocolLabel: getProtocolLabel(row.protocolSlug),
        provenanceTier: row.provenanceTier,
        metricSlug: row.metricSlug,
        metricLabel: getMetricLabel(row.metricSlug),
        unit: row.unit,
        higherIsBetter: row.higherIsBetter,
        metricValue: toFiniteNumber(row.metricValue),
        ciLower: toFiniteNumber(row.ciLower),
        ciUpper: toFiniteNumber(row.ciUpper),
        sampleSize: row.sampleSize,
        evaluatedAt: row.evaluatedAt,
        sourceSlug: row.sourceSlug,
        sourceUrl: row.sourceUrl,
        sourceVersion: row.sourceVersion,
        licenseSlug: row.licenseSlug,
        attributionText: row.attributionText,
      });
      evidenceBySummaryId.set(row.summaryId, existing);
    }
  }

  const summaries: TaskFitSummaryItem[] = snapshot ? await loadSnapshotSummaries(db, modelSlug) : summaryRows.map((row) => ({
    id: row.id,
    bestSupportedSummary: row.bestSupportedSummary,
    tradeoffsSummary: row.tradeoffsSummary,
    limitsSummary: row.limitsSummary,
    confidenceLevel: row.confidenceLevel,
    generatedAt: row.generatedAt,
    reviewedByHuman: row.reviewedByHuman,
    evidence: evidenceBySummaryId.get(row.id) ?? [],
  }));

  return { model, scores, taskFitSummaries: summaries };
}

export function formatCountNoun(count: number, singular: string, plural: string): string {
  const rule = new Intl.PluralRules("en-US").select(count);
  return `${count.toLocaleString("en-US")} ${rule === "one" ? singular : plural}`;
}

export function formatMetricReading(value: number, unit: string): string {
  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: unit === "elo" ? 0 : 2,
  }).format(value);
  if (unit === "%") return `${formatted}%`;
  if (unit === "elo") return `${formatted} Elo`;
  if (unit === "usd") return `$${formatted}`;
  return `${formatted} ${unit}`;
}

export function formatParameterSummary(
  totalParamsB: number | null,
  activeParamsB: number | null,
): string {
  if (totalParamsB === null && activeParamsB === null) {
    return "Not disclosed";
  }
  const fmt = (val: number) =>
    `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(val)}B`;
  if (totalParamsB !== null && activeParamsB !== null && activeParamsB !== totalParamsB) {
    return `${fmt(totalParamsB)} total (${fmt(activeParamsB)} active)`;
  }
  if (totalParamsB !== null) {
    return fmt(totalParamsB);
  }
  return `${fmt(activeParamsB!)} active`;
}

export function formatTokenCount(tokens: number | null): string {
  if (tokens === null) return "Not disclosed";
  return `${new Intl.NumberFormat("en-US").format(tokens)} tokens`;
}
