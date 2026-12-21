import {
  ArrowLeft,
  CircleCheck,
  ExternalLink,
  Info,
  TriangleAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import {
  type BenchmarkChartDatum,
  ModelBenchmarkChart,
} from "@/components/model-benchmark-chart";
import {
  ACCESS_TYPE_LABELS,
  type AccessType,
  type CatalogModelDetail,
  CONFIDENCE_LEVEL_LABELS,
  type ConfidenceLevel,
  EVIDENCE_ROLE_LABELS,
  type EvidenceRole,
  formatMetricReading,
  formatParameterSummary,
  formatTokenCount,
  getModelDetail,
  LIFECYCLE_STATUS_LABELS,
  type LifecycleStatus,
  LOCAL_16GB_TIER_LABELS,
  type Local16gbTier,
  PROVENANCE_TIER_LABELS,
} from "@/lib/server/catalog";
import { slug as slugSchema } from "@/lib/server/validate";

type ModelDetailPageProps = {
  params: Promise<{ slug: string }>;
};

const loadModelCached = cache(async (modelSlug: string): Promise<
  | { status: "ok"; detail: CatalogModelDetail }
  | { status: "not_found" }
  | { status: "unavailable" }
> => {
  const parsed = slugSchema.safeParse(modelSlug);
  if (!parsed.success) {
    return { status: "not_found" };
  }
  try {
    const detail = await getModelDetail(parsed.data);
    if (!detail) return { status: "not_found" };
    return { status: "ok", detail };
  } catch {
    return { status: "unavailable" };
  }
});

export async function generateMetadata({ params }: ModelDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const result = await loadModelCached(slug);
  if (result.status !== "ok") {
    return { title: "Model" };
  }
  return {
    title: result.detail.model.name,
    description: `${result.detail.model.name} by ${result.detail.model.provider} — verified specs, redistributable benchmark scores, and evidence-backed task-fit limits.`,
  };
}

function accessBadgeClass(accessType: AccessType): string {
  switch (accessType) {
    case "open_weights":
      return "border-sky-200 bg-sky-50 text-sky-900";
    case "hybrid":
      return "border-indigo-200 bg-indigo-50 text-indigo-900";
    case "api_closed":
      return "border-zinc-200 bg-zinc-100 text-zinc-800";
  }
}

function ramBadgeClass(tier: Local16gbTier): string {
  switch (tier) {
    case "ideal_16gb":
      return "border-emerald-200 bg-emerald-50 text-emerald-900";
    case "borderline_16gb":
      return "border-amber-200 bg-amber-50 text-amber-900";
    case "exceeds_16gb":
      return "border-zinc-200 bg-zinc-100 text-zinc-700";
  }
}

function lifecycleBadgeClass(status: LifecycleStatus): string {
  switch (status) {
    case "active":
      return "border-emerald-200 bg-emerald-50/70 text-emerald-900";
    case "deprecated":
      return "border-amber-300 bg-amber-50 text-amber-900";
    case "shut_down":
      return "border-rose-300 bg-rose-50 text-rose-900";
  }
}

function confidenceBadgeClass(level: ConfidenceLevel): string {
  switch (level) {
    case "high":
      return "border-emerald-200 bg-emerald-50 text-emerald-900";
    case "medium":
      return "border-sky-200 bg-sky-50 text-sky-900";
    case "low":
      return "border-amber-200 bg-amber-50 text-amber-900";
    case "insufficient":
      return "border-zinc-200 bg-zinc-100 text-zinc-700";
  }
}

function evidenceRoleBadgeClass(role: EvidenceRole): string {
  switch (role) {
    case "strength":
      return "border-emerald-200 bg-emerald-50 text-emerald-900";
    case "tradeoff":
      return "border-sky-200 bg-sky-50 text-sky-900";
    case "limit":
      return "border-amber-200 bg-amber-50 text-amber-900";
  }
}

function formatCiRange(
  ciLower: number | null,
  ciUpper: number | null,
  unit: string,
): string {
  if (ciLower === null || ciUpper === null) return "Not reported";
  const fmt = (v: number) =>
    new Intl.NumberFormat("en-US", {
      maximumFractionDigits: unit === "elo" ? 0 : 2,
    }).format(v);
  return `[${fmt(ciLower)}, ${fmt(ciUpper)}]`;
}

function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export default async function ModelDetailPage({ params }: ModelDetailPageProps) {
  const { slug } = await params;
  const result = await loadModelCached(slug);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "unavailable") {
    return (
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <Link
          href="/models"
          className="pressable inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          Back to models
        </Link>
        <div
          role="status"
          className="mt-6 rounded-lg border border-border bg-muted/40 p-6 text-sm text-muted-foreground"
        >
          <p className="font-medium text-foreground">Model details temporarily unavailable</p>
          <p className="mt-1">Please try again shortly.</p>
        </div>
      </main>
    );
  }

  const { model, scores, taskFitSummaries } = result.detail;

  const chartPoints: BenchmarkChartDatum[] = scores.map((score) => ({
    benchmarkSlug: score.benchmarkSlug,
    benchmarkLabel: score.benchmarkLabel,
    benchmarkVersionSlug: score.benchmarkVersionSlug,
    protocolSlug: score.protocolSlug,
    protocolLabel: score.protocolLabel,
    metricSlug: score.metricSlug,
    metricLabel: score.metricLabel,
    unit: score.unit,
    higherIsBetter: score.higherIsBetter,
    metricValue: score.metricValue,
    ciLower: score.ciLower,
    ciUpper: score.ciUpper,
    sampleSize: score.sampleSize,
    evaluatedAt: score.evaluatedAt,
    sourceSlug: score.sourceSlug,
  }));

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <nav aria-label="Breadcrumb">
        <Link
          href="/models"
          className="pressable inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          Back to models
        </Link>
      </nav>

      <header className="mt-4 border-b border-border pb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="wrap-anywhere text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              {model.name}
            </h1>
            <p className="wrap-anywhere mt-2 text-sm text-muted-foreground sm:text-base">
              {model.provider} · {model.modalityLabel} ·{" "}
              <span className="font-mono text-xs sm:text-sm">{model.version}</span>
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5 sm:justify-end">
            <span
              className={`ui-chip shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${accessBadgeClass(model.accessType)}`}
            >
              {ACCESS_TYPE_LABELS[model.accessType]}
            </span>

            {model.weightsLicense !== null && (
              <span className="ui-chip shrink-0 whitespace-nowrap rounded-full border border-border bg-muted/70 px-2.5 py-0.5 text-xs font-medium text-foreground">
                {model.weightsLicense}
              </span>
            )}

            {model.weightsCommercialAllowed === false && (
              <span className="ui-chip shrink-0 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900">
                Non-commercial
              </span>
            )}

            {model.local16gbTier !== null && (
              <span
                className={`ui-chip shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${ramBadgeClass(model.local16gbTier)}`}
              >
                {LOCAL_16GB_TIER_LABELS[model.local16gbTier]}
              </span>
            )}

            <span
              className={`ui-chip shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${lifecycleBadgeClass(model.lifecycleStatus)}`}
            >
              {LIFECYCLE_STATUS_LABELS[model.lifecycleStatus]}
            </span>
          </div>
        </div>
      </header>

      <section aria-labelledby="specs-heading" className="py-8">
        <h2 id="specs-heading" className="text-xl font-semibold tracking-tight text-foreground">
          Specifications &amp; deployment profile
        </h2>

        <dl className="mt-4 grid grid-cols-1 gap-4 rounded-lg border border-border bg-background p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">Context window</dt>
            <dd className="tabular-nums mt-1 text-base font-semibold text-foreground">
              {formatTokenCount(model.contextWindow)}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">Max output tokens</dt>
            <dd className="tabular-nums mt-1 text-base font-semibold text-foreground">
              {formatTokenCount(model.maxOutputTokens)}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">Parameter count</dt>
            <dd className="tabular-nums mt-1 text-base font-semibold text-foreground">
              {formatParameterSummary(model.totalParamsB, model.activeParamsB)}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">Weights license</dt>
            <dd className="wrap-anywhere mt-1 text-base font-semibold text-foreground">
              {model.weightsLicense ?? "Not disclosed"}
            </dd>
            {model.weightsCommercialAllowed !== null && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {model.weightsCommercialAllowed
                  ? "Commercial use permitted (verify license terms)"
                  : "Non-commercial weights"}
              </p>
            )}
          </div>
        </dl>

        {model.local16gbTier !== null && (
          <p className="mt-3 text-xs text-muted-foreground">
            16 GB local tier ({LOCAL_16GB_TIER_LABELS[model.local16gbTier]}): parameter-count
            screening estimate only; confirm memory footprint with deployment measurements.
          </p>
        )}
      </section>

      <section aria-labelledby="task-fit-heading" className="border-t border-border py-8">
        <h2 id="task-fit-heading" className="text-xl font-semibold tracking-tight text-foreground">
          Evidence-backed task-fit assessment
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Summaries are published only after human review and verification that all linked
          evidence snapshots permit redistribution.
        </p>

        {taskFitSummaries.length === 0 ? (
          <p className="mt-4 rounded-lg border border-border bg-muted/40 p-5 text-sm text-muted-foreground">
            No human-reviewed task-fit summary is published for this model yet.
          </p>
        ) : (
          <div className="mt-5 space-y-5">
            {taskFitSummaries.map((summary) => (
              <article
                key={summary.id}
                className="min-w-0 rounded-lg border border-border bg-background p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`ui-chip shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${confidenceBadgeClass(summary.confidenceLevel)}`}
                    >
                      {CONFIDENCE_LEVEL_LABELS[summary.confidenceLevel]}
                    </span>
                    {summary.reviewedByHuman && (
                      <span className="ui-chip shrink-0 whitespace-nowrap rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                        Human-reviewed
                      </span>
                    )}
                  </div>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    Generated {summary.generatedAt.slice(0, 10)}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="min-w-0 rounded-md border border-border/70 bg-muted/20 p-3.5">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <CircleCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                      Best supported for
                    </h3>
                    <p className="wrap-anywhere mt-2 text-sm leading-relaxed text-foreground">
                      {summary.bestSupportedSummary}
                    </p>
                  </div>

                  <div className="min-w-0 rounded-md border border-border/70 bg-muted/20 p-3.5">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Info className="h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                      Trade-offs
                    </h3>
                    <p className="wrap-anywhere mt-2 text-sm leading-relaxed text-foreground">
                      {summary.tradeoffsSummary}
                    </p>
                  </div>

                  <div className="min-w-0 rounded-md border border-border/70 bg-muted/20 p-3.5">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <TriangleAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                      Limits &amp; unknowns
                    </h3>
                    <p className="wrap-anywhere mt-2 text-sm leading-relaxed text-foreground">
                      {summary.limitsSummary}
                    </p>
                  </div>
                </div>

                {summary.evidence.length > 0 && (
                  <div className="mt-5 border-t border-border/70 pt-4">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Linked redistributable evidence ({summary.evidence.length})
                    </h4>
                    <ul className="mt-3 space-y-2.5">
                      {summary.evidence.map((ev) => (
                        <li
                          key={`${summary.id}-${ev.resultId}-${ev.evidenceRole}`}
                          className="min-w-0 rounded-md border border-border/70 bg-background p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span
                                className={`ui-chip shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 font-medium ${evidenceRoleBadgeClass(ev.evidenceRole)}`}
                              >
                                {EVIDENCE_ROLE_LABELS[ev.evidenceRole]}
                              </span>
                              <span className="wrap-anywhere font-semibold text-foreground">
                                {ev.benchmarkLabel}
                              </span>
                              <span className="text-muted-foreground">
                                ({ev.benchmarkVersionSlug})
                              </span>
                            </div>

                            <span className="tabular-nums shrink-0 font-semibold text-foreground">
                              {ev.metricValue !== null
                                ? formatMetricReading(ev.metricValue, ev.unit)
                                : "Not reported"}
                            </span>
                          </div>

                          <p className="wrap-anywhere mt-1.5 text-muted-foreground">
                            {ev.metricLabel} · {ev.protocolLabel} ·{" "}
                            {PROVENANCE_TIER_LABELS[ev.provenanceTier]} · 95% CI:{" "}
                            <span className="tabular-nums">
                              {formatCiRange(ev.ciLower, ev.ciUpper, ev.unit)}
                            </span>
                            {ev.sampleSize !== null && (
                              <>
                                {" "}
                                · n=
                                <span className="tabular-nums">
                                  {ev.sampleSize.toLocaleString("en-US")}
                                </span>
                              </>
                            )}
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                            <span className="wrap-anywhere">
                              Source: {ev.sourceSlug}
                              {ev.sourceVersion ? ` (${ev.sourceVersion})` : ""} · License:{" "}
                              {ev.licenseSlug}
                            </span>
                            {isSafeHttpUrl(ev.sourceUrl) && (
                              <a
                                href={ev.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
                              >
                                Source
                                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="benchmarks-heading" className="border-t border-border py-8">
        <div className="flex flex-col gap-1">
          <h2 id="benchmarks-heading" className="text-xl font-semibold tracking-tight text-foreground">
            Verified benchmark results
          </h2>
          <p className="text-sm text-muted-foreground">
            Only published, redistributable benchmark snapshots are displayed. Missing or
            non-redistributable sources are intentionally omitted.
          </p>
        </div>

        {scores.length === 0 ? (
          <p className="mt-4 rounded-lg border border-border bg-muted/40 p-5 text-sm text-muted-foreground">
            No redistributable benchmark results are published for this model yet.
          </p>
        ) : (
          <div className="mt-5 space-y-6">
            <ModelBenchmarkChart modelName={model.name} results={chartPoints} />

            <div className="overflow-x-auto rounded-lg border border-border bg-background">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <caption className="sr-only">
                  Verified redistributable benchmark results for {model.name}
                </caption>
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                    <th scope="col" className="px-4 py-3">
                      Benchmark
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Protocol &amp; provenance
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Metric
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Score
                    </th>
                    <th scope="col" className="px-4 py-3">
                      95% CI
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Sample size
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Evaluated
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Source &amp; attribution
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {scores.map((score) => (
                    <tr
                      key={`${score.benchmarkVersionSlug}-${score.protocolSlug}-${score.metricSlug}-${score.evaluatedAt}`}
                      className="align-top"
                    >
                      <td className="wrap-anywhere px-4 py-3">
                        <div className="font-medium text-foreground">{score.benchmarkLabel}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {score.benchmarkVersionLabel}
                        </div>
                      </td>
                      <td className="wrap-anywhere px-4 py-3">
                        <div className="text-foreground">{score.protocolLabel}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {PROVENANCE_TIER_LABELS[score.provenanceTier]}
                        </div>
                      </td>
                      <td className="wrap-anywhere px-4 py-3">
                        <div className="text-foreground">{score.metricLabel}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {score.higherIsBetter ? "Higher is better" : "Lower is better"}
                        </div>
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 font-semibold text-foreground">
                        {formatMetricReading(score.metricValue, score.unit)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {formatCiRange(score.ciLower, score.ciUpper, score.unit)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {score.sampleSize !== null
                          ? score.sampleSize.toLocaleString("en-US")
                          : "Not reported"}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {score.evaluatedAt}
                      </td>
                      <td className="wrap-anywhere px-4 py-3 text-xs text-muted-foreground">
                        <div className="font-medium text-foreground">{score.sourceSlug}</div>
                        <div className="mt-0.5">{score.attributionText}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
