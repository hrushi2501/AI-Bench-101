// Bench 101's reviewed Postgres SQL remains the migration authority.
// This is the TypeScript query mapping of research/05-upgradable-db-schema.sql.
// Never generate or push production DDL from this file; RLS, indexes and checks
// are maintained in the source SQL and reviewed database migrations.
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgSchema,
  pgTable,
  pgView,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const schemaMigrations = pgTable("schema_migrations", {
  version: text("version").primaryKey(),
  description: text("description").notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const licenses = pgTable("licenses", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  spdxId: text("spdx_id"),
  isOsiApproved: boolean("is_osi_approved").notNull().default(false),
  commercialAllowed: boolean("commercial_allowed").notNull().default(false),
  attributionRequired: boolean("attribution_required").notNull().default(true),
  licenseUrl: text("license_url"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const modalities = pgTable("modalities", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  displayOrder: integer("display_order").notNull().default(100),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const taskCategories = pgTable("task_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  modalityId: uuid("modality_id").notNull().references(() => modalities.id, { onDelete: "restrict" }),
  parentId: uuid("parent_id").references((): AnyPgColumn => taskCategories.id, { onDelete: "set null" }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const sourceSnapshots = pgTable("source_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceSlug: text("source_slug").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceVersion: text("source_version"),
  licenseSlug: text("license_slug").notNull(),
  redistributionAllowed: boolean("redistribution_allowed").notNull().default(false),
  attributionText: text("attribution_text").notNull(),
  sha256Checksum: text("sha256_checksum").notNull(),
  rawArtifactId: text("raw_artifact_id"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.sourceSlug, table.sha256Checksum),
]);

export const ingestionBatches = pgTable("ingestion_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  pipelineName: text("pipeline_name").notNull(),
  pipelineVersion: text("pipeline_version").notNull(),
  status: text("status", { enum: ["running","staged","published","failed","rolled_back"] }).notNull(),
  recordsUpserted: integer("records_upserted").notNull().default(0),
  recordsQuarantined: integer("records_quarantined").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true, mode: "string" }),
  notes: text("notes"),
});

export const ingestionBatchSnapshots = pgTable("ingestion_batch_snapshots", {
  batchId: uuid("batch_id").notNull().references(() => ingestionBatches.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => sourceSnapshots.id, { onDelete: "restrict" }),
}, (table) => [
  primaryKey({ columns: [table.batchId, table.snapshotId] }),
]);

export const providers = pgTable("providers", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  providerType: text("provider_type", { enum: ["lab","api_host","open_community","hybrid"] }).notNull(),
  websiteUrl: text("website_url"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const models = pgTable("models", {
  id: uuid("id").primaryKey().defaultRandom(),
  providerId: uuid("provider_id").notNull().references(() => providers.id, { onDelete: "restrict" }),
  primaryModalityId: uuid("primary_modality_id").notNull().references(() => modalities.id, { onDelete: "restrict" }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  accessType: text("access_type", { enum: ["api_closed","open_weights","hybrid"] }).notNull(),
  isPublished: boolean("is_published").notNull().default(false),
  weightsLicense: text("weights_license").references(() => licenses.slug, { onUpdate: "cascade", onDelete: "restrict" }),
  apiCommercialAllowed: boolean("api_commercial_allowed"),
  lifecycleStatus: text("lifecycle_status", { enum: ["active","deprecated","shut_down"] }).notNull().default("active"),
  replacedByModelId: uuid("replaced_by_model_id").references((): AnyPgColumn => models.id, { onDelete: "set null" }),
  releaseDate: date("release_date", { mode: "string" }),
  metadataSchemaVersion: integer("metadata_schema_version").notNull().default(1),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const modelVersions = pgTable("model_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelId: uuid("model_id").notNull().references(() => models.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  versionLabel: text("version_label").notNull(),
  contextWindow: integer("context_window"),
  maxOutputTokens: integer("max_output_tokens"),
  totalParamsB: numeric("total_params_b", { precision: 10, scale: 2 }),
  activeParamsB: numeric("active_params_b", { precision: 10, scale: 2 }),
  isCurrent: boolean("is_current").notNull().default(true),
  releasedAt: date("released_at", { mode: "string" }),
  metadataSchemaVersion: integer("metadata_schema_version").notNull().default(1),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const modelAliases = pgTable("model_aliases", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id, { onDelete: "cascade" }),
  sourceName: text("source_name").notNull(),
  rawIdentifier: text("raw_identifier").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.sourceName, table.rawIdentifier),
]);

export const modelDeployments = pgTable("model_deployments", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id, { onDelete: "cascade" }),
  hostProviderId: uuid("host_provider_id").notNull().references(() => providers.id, { onDelete: "restrict" }),
  endpointSlug: text("endpoint_slug").notNull(),
  deploymentType: text("deployment_type", { enum: ["serverless_api","dedicated","local_quantized","batch_api"] }).notNull(),
  quantization: text("quantization"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.modelVersionId, table.hostProviderId, table.endpointSlug),
]);

export const modelDeploymentPrices = pgTable("model_deployment_prices", {
  id: uuid("id").primaryKey().defaultRandom(),
  deploymentId: uuid("deployment_id").notNull().references(() => modelDeployments.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").references(() => sourceSnapshots.id, { onDelete: "set null" }),
  inputPricePer1mUsd: numeric("input_price_per_1m_usd", { precision: 10, scale: 4 }),
  outputPricePer1mUsd: numeric("output_price_per_1m_usd", { precision: 10, scale: 4 }),
  cachedInputPricePer1mUsd: numeric("cached_input_price_per_1m_usd", { precision: 10, scale: 4 }),
  unitPriceUsd: numeric("unit_price_usd", { precision: 10, scale: 6 }),
  unitPriceBasis: text("unit_price_basis"),
  medianTtftMs: integer("median_ttft_ms"),
  medianTtfatMs: integer("median_ttfat_ms"),
  medianTps: numeric("median_tps", { precision: 10, scale: 2 }),
  effectiveFrom: timestamp("effective_from", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  effectiveTo: timestamp("effective_to", { withTimezone: true, mode: "string" }),
  isCurrent: boolean("is_current").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const modelCapabilities = pgTable("model_capabilities", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
});

export const modelVersionCapabilities = pgTable("model_version_capabilities", {
  modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id, { onDelete: "cascade" }),
  capabilityId: uuid("capability_id").notNull().references(() => modelCapabilities.id, { onDelete: "cascade" }),
  supportLevel: text("support_level", { enum: ["supported","partial","experimental"] }).notNull().default("supported"),
}, (table) => [
  primaryKey({ columns: [table.modelVersionId, table.capabilityId] }),
]);

export const populationCohorts = pgTable("population_cohorts", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  modalityId: uuid("modality_id").notNull().references(() => modalities.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  inclusionRule: text("inclusion_rule").notNull(),
  cohortVersion: text("cohort_version").notNull().default("2026-11"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const populationCohortMembers = pgTable("population_cohort_members", {
  cohortId: uuid("cohort_id").notNull().references(() => populationCohorts.id, { onDelete: "cascade" }),
  modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.cohortId, table.modelVersionId] }),
]);

export const harnesses = pgTable("harnesses", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  harnessType: text("harness_type", { enum: ["open_source","proprietary_cli","api_framework","custom"] }).notNull(),
  languageRuntime: text("language_runtime"),
  resourceTier: text("resource_tier", { enum: ["ultra_light","standard","container_heavy"] }),
  peakRamMb: integer("peak_ram_mb"),
  startupTimeMs: integer("startup_time_ms"),
  supportsSkillsSpec: boolean("supports_skills_spec").notNull().default(false),
  supportsMcp: boolean("supports_mcp").notNull().default(false),
  sandboxModel: text("sandbox_model"),
  sourceUrl: text("source_url"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  skillType: text("skill_type", { enum: ["procedural_markdown","workflow_template","code_module"] }).notNull(),
  summary: text("summary").notNull(),
  maintainerStatus: text("maintainer_status", { enum: ["active","community","unmaintained"] }).default("active"),
  requiredPermissions: text("required_permissions").array().notNull().default(sql`ARRAY[]::text[]`),
  sourceUrl: text("source_url"),
  license: text("license").references(() => licenses.slug, { onUpdate: "cascade", onDelete: "restrict" }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const skillVersions = pgTable("skill_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
  versionLabel: text("version_label").notNull(),
  tokenOverhead: integer("token_overhead"),
  moduleCount: integer("module_count"),
  requiredCapabilitySlugs: text("required_capability_slugs").array().notNull().default(sql`ARRAY[]::text[]`),
  isCurrent: boolean("is_current").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.skillId, table.versionLabel),
]);

export const skillVersionCapabilities = pgTable("skill_version_capabilities", {
  skillVersionId: uuid("skill_version_id").notNull().references(() => skillVersions.id, { onDelete: "cascade" }),
  capabilityId: uuid("capability_id").notNull().references(() => modelCapabilities.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.skillVersionId, table.capabilityId] }),
]);

export const mcpIntegrations = pgTable("mcp_integrations", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  transport: text("transport", { enum: ["stdio","sse","streamable_http"] }).notNull(),
  toolCount: integer("tool_count"),
  tokenSchemaOverhead: integer("token_schema_overhead"),
  authRequired: boolean("auth_required").notNull().default(true),
  sourceUrl: text("source_url"),
  license: text("license").references(() => licenses.slug, { onUpdate: "cascade", onDelete: "restrict" }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const benchmarks = pgTable("benchmarks", {
  id: uuid("id").primaryKey().defaultRandom(),
  modalityId: uuid("modality_id").notNull().references(() => modalities.id, { onDelete: "restrict" }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  methodologySummary: text("methodology_summary").notNull(),
  whatItMeasures: text("what_it_measures").notNull(),
  whatItMisses: text("what_it_misses").notNull(),
  sourceUrl: text("source_url").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const benchmarkVersions = pgTable("benchmark_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  versionLabel: text("version_label").notNull(),
  taskCount: integer("task_count"),
  saturationStatus: text("saturation_status", { enum: ["active","near_saturated","saturated","deprecated"] }).notNull().default("active"),
  releasedAt: date("released_at", { mode: "string" }),
  sourceUrl: text("source_url").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const metrics = pgTable("metrics", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  versionLabel: text("version_label").notNull().default("1.0"),
  isComposite: boolean("is_composite").notNull().default(false),
  benchmarkVersionId: uuid("benchmark_version_id").references(() => benchmarkVersions.id, { onDelete: "set null" }),
  unit: text("unit").notNull(),
  higherIsBetter: boolean("higher_is_better").notNull().default(true),
  scaleMin: numeric("scale_min", { precision: 14, scale: 4 }),
  scaleMax: numeric("scale_max", { precision: 14, scale: 4 }),
  definition: text("definition").notNull(),
  caveats: text("caveats"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const benchmarkTaskMap = pgTable("benchmark_task_map", {
  benchmarkVersionId: uuid("benchmark_version_id").notNull().references(() => benchmarkVersions.id, { onDelete: "cascade" }),
  taskCategoryId: uuid("task_category_id").notNull().references(() => taskCategories.id, { onDelete: "cascade" }),
  relevanceWeight: numeric("relevance_weight", { precision: 3, scale: 2 }).notNull().default("1.00"),
}, (table) => [
  primaryKey({ columns: [table.benchmarkVersionId, table.taskCategoryId] }),
]);

export const benchmarkSelections = pgTable("benchmark_selections", {
  id: uuid("id").primaryKey().defaultRandom(),
  selectionVersion: text("selection_version").notNull(),
  taskCategoryId: uuid("task_category_id").notNull().references(() => taskCategories.id, { onDelete: "cascade" }),
  cohortId: uuid("cohort_id").notNull().references(() => populationCohorts.id, { onDelete: "cascade" }),
  benchmarkVersionId: uuid("benchmark_version_id").notNull().references(() => benchmarkVersions.id, { onDelete: "cascade" }),
  selectionTier: text("selection_tier", { enum: ["default_comparison","specialist","historical"] }).notNull(),
  displayOrder: integer("display_order").notNull().default(10),
  compositeScore: numeric("composite_score", { precision: 5, scale: 2 }),
  eligibleModelsCount: integer("eligible_models_count"),
  evaluatedModelsCount: integer("evaluated_models_count"),
  comparableModelsCount: integer("comparable_models_count"),
  coveragePct: numeric("coverage_pct", { precision: 5, scale: 2 }),
  redundancyPenalty: numeric("redundancy_penalty", { precision: 5, scale: 2 }).default("0.00"),
  selectionRationale: text("selection_rationale"),
  isCurrent: boolean("is_current").notNull().default(true),
  effectiveFrom: timestamp("effective_from", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.selectionVersion, table.taskCategoryId, table.cohortId, table.benchmarkVersionId),
]);

export const evaluationProtocols = pgTable("evaluation_protocols", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  benchmarkVersionId: uuid("benchmark_version_id").notNull().references(() => benchmarkVersions.id, { onDelete: "cascade" }),
  harnessId: uuid("harness_id").references(() => harnesses.id, { onDelete: "set null" }),
  harnessVersion: text("harness_version"),
  reasoningEffort: text("reasoning_effort"),
  executionBudgetUsd: numeric("execution_budget_usd", { precision: 10, scale: 4 }),
  styleControl: boolean("style_control"),
  subtitleMode: text("subtitle_mode"),
  durationBucket: text("duration_bucket"),
  provenanceTier: text("provenance_tier", { enum: ["standardized_harness","third_party_leaderboard","self_reported"] }).notNull(),
  protocolNotes: text("protocol_notes"),
  conditions: jsonb("conditions").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const evalRuns = pgTable("eval_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  protocolId: uuid("protocol_id").notNull().references(() => evaluationProtocols.id, { onDelete: "restrict" }),
  modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => sourceSnapshots.id, { onDelete: "restrict" }),
  batchId: uuid("batch_id").references(() => ingestionBatches.id, { onDelete: "set null" }),
  pairedEvalGroupId: uuid("paired_eval_group_id"),
  evalCondition: text("eval_condition", { enum: ["standard","baseline_no_skill","with_curated_skill","with_self_skill"] }).notNull().default("standard"),
  evaluatedAt: date("evaluated_at", { mode: "string" }).notNull(),
  rawArtifactId: text("raw_artifact_id"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const evalRunSkills = pgTable("eval_run_skills", {
  evalRunId: uuid("eval_run_id").notNull().references(() => evalRuns.id, { onDelete: "cascade" }),
  skillVersionId: uuid("skill_version_id").notNull().references(() => skillVersions.id, { onDelete: "restrict" }),
  wasInvoked: boolean("was_invoked"),
}, (table) => [
  primaryKey({ columns: [table.evalRunId, table.skillVersionId] }),
]);

export const benchmarkResults = pgTable("benchmark_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  evalRunId: uuid("eval_run_id").notNull().references(() => evalRuns.id, { onDelete: "cascade" }),
  metricId: uuid("metric_id").notNull().references(() => metrics.id, { onDelete: "restrict" }),
  metricValue: numeric("metric_value", { precision: 14, scale: 4 }),
  ciLower: numeric("ci_lower", { precision: 14, scale: 4 }),
  ciUpper: numeric("ci_upper", { precision: 14, scale: 4 }),
  stdError: numeric("std_error", { precision: 14, scale: 4 }),
  sampleSize: integer("sample_size"),
  isPrimary: boolean("is_primary").notNull().default(false),
  isMissing: boolean("is_missing").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (table) => [
  unique().on(table.evalRunId, table.metricId),
]);

export const taskFitSummaries = pgTable("task_fit_summaries", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id, { onDelete: "cascade" }),
  taskCategoryId: uuid("task_category_id").notNull().references(() => taskCategories.id, { onDelete: "cascade" }),
  harnessId: uuid("harness_id").references(() => harnesses.id, { onDelete: "set null" }),
  batchId: uuid("batch_id").references(() => ingestionBatches.id, { onDelete: "set null" }),
  bestSupportedSummary: text("best_supported_summary").notNull(),
  tradeoffsSummary: text("tradeoffs_summary").notNull(),
  limitsSummary: text("limits_summary").notNull(),
  confidenceLevel: text("confidence_level", { enum: ["high","medium","low","insufficient"] }).notNull(),
  generatedAt: timestamp("generated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  reviewedByHuman: boolean("reviewed_by_human").notNull().default(false),
}, (table) => [
  unique().on(table.modelVersionId, table.taskCategoryId, table.harnessId),
]);

export const taskFitEvidence = pgTable("task_fit_evidence", {
  summaryId: uuid("summary_id").notNull().references(() => taskFitSummaries.id, { onDelete: "cascade" }),
  resultId: uuid("result_id").notNull().references(() => benchmarkResults.id, { onDelete: "cascade" }),
  evidenceRole: text("evidence_role", { enum: ["strength","tradeoff","limit"] }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.summaryId, table.resultId, table.evidenceRole] }),
]);

const modelColumns = () => ({
  modelSlug: text("model_slug").notNull(),
  modelName: text("model_name").notNull(),
  providerSlug: text("provider_slug").notNull(),
  providerName: text("provider_name").notNull(),
  modalitySlug: text("modality_slug").notNull(),
  accessType: text("access_type", { enum: ["api_closed", "open_weights", "hybrid"] }).notNull(),
  weightsLicense: text("weights_license"),
  weightsCommercialAllowed: boolean("weights_commercial_allowed"),
  lifecycleStatus: text("lifecycle_status", { enum: ["active", "deprecated", "shut_down"] }).notNull(),
  versionSlug: text("version_slug").notNull(),
  contextWindow: integer("context_window"),
  maxOutputTokens: integer("max_output_tokens"),
  totalParamsB: numeric("total_params_b", { precision: 10, scale: 2 }),
  activeParamsB: numeric("active_params_b", { precision: 10, scale: 2 }),
  local16gbTier: text("local_16gb_tier", { enum: ["ideal_16gb", "borderline_16gb", "exceeds_16gb"] }),
});
export const publicModelsCatalog = pgView("public_models_catalog", modelColumns()).existing();

const resultColumns = () => ({
  benchmarkSlug: text("benchmark_slug").notNull(),
  benchmarkVersionSlug: text("benchmark_version_slug").notNull(),
  protocolSlug: text("protocol_slug").notNull(),
  provenanceTier: text("provenance_tier", { enum: ["standardized_harness", "third_party_leaderboard", "self_reported"] }).notNull(),
  modelVersionSlug: text("model_version_slug").notNull(),
  metricSlug: text("metric_slug").notNull(),
  unit: text("unit").notNull(),
  higherIsBetter: boolean("higher_is_better").notNull(),
  metricValue: numeric("metric_value", { precision: 14, scale: 4 }).notNull(),
  ciLower: numeric("ci_lower", { precision: 14, scale: 4 }),
  ciUpper: numeric("ci_upper", { precision: 14, scale: 4 }),
  sampleSize: integer("sample_size"),
  evaluatedAt: date("evaluated_at", { mode: "string" }).notNull(),
  sourceSlug: text("source_slug").notNull(),
  attributionText: text("attribution_text").notNull(),
});
export const publicLeaderboardResults = pgView("public_leaderboard_results", resultColumns()).existing();

const publication = pgSchema("bench_publication");
export const activePublication = publication.table("active", {
  singleton: boolean("singleton").notNull(),
  releaseId: uuid("release_id"),
});
export const activeCatalogModels = publication.view("active_models", modelColumns()).existing();
export const activeCatalogResults = publication.view("active_results", resultColumns()).existing();
