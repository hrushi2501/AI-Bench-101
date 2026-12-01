import { Suspense } from "react";
import { ChevronRight, Cpu, Layers, ShieldCheck } from "lucide-react";
import Link from "next/link";
import {
  type CatalogSummary,
  formatCountNoun,
  getCatalogSummary,
} from "@/lib/server/catalog";

async function loadSummary(): Promise<CatalogSummary | null> {
  try {
    return await getCatalogSummary();
  } catch {
    return null;
  }
}

export default function HomePage() {

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <section aria-labelledby="hero-heading" className="pb-10">
        <p className="text-sm font-medium text-muted-foreground">
          Evidence-driven model discovery
        </p>
        <h1
          id="hero-heading"
          className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-foreground sm:text-5xl"
        >
          Find the right AI model for your task.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
          Compare verified models by modality, hardware fit, and redistributable benchmark
          evidence — with documented strengths, trade-offs, and limits.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href="/recommend"
            className="pressable inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground"
          >
            Compare models for a task
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </section>

      <Suspense fallback={<p role="status">Loading catalog summary…</p>}>
        <CatalogOverview />
      </Suspense>
    </main>
  );
}

async function CatalogOverview() {
  const summary = await loadSummary();
  const hasPublishedModels = summary !== null && summary.publishedModelCount > 0;
  return (
    <>
      <section aria-labelledby="catalog-overview-heading" className="border-t border-border py-8">
        <h2 id="catalog-overview-heading" className="sr-only">
          Catalog summary
        </h2>

        {summary === null ? (
          <div
            role="status"
            className="rounded-lg border border-border bg-muted/50 p-5 text-sm text-muted-foreground"
          >
            Live catalog statistics are temporarily unavailable. Please try again shortly or browse
            the{" "}
            <Link href="/models" className="font-medium text-foreground underline underline-offset-4">
              model directory
            </Link>
            .
          </div>
        ) : (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="min-w-0 rounded-lg border border-border bg-background p-5">
              <dt className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
                Published models
              </dt>
              <dd className="tabular-nums mt-2 text-3xl font-semibold tracking-tight text-foreground">
                {summary.publishedModelCount.toLocaleString("en-US")}
              </dd>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatCountNoun(summary.publishedModelCount, "verified model", "verified models")}
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-background p-5">
              <dt className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
                Active modalities
              </dt>
              <dd className="tabular-nums mt-2 text-3xl font-semibold tracking-tight text-foreground">
                {summary.activeModalityCount.toLocaleString("en-US")}
              </dd>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatCountNoun(summary.activeModalityCount, "modality", "modalities")} with live entries
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-background p-5">
              <dt className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                Public benchmarks
              </dt>
              <dd className="tabular-nums mt-2 text-3xl font-semibold tracking-tight text-foreground">
                {summary.publicBenchmarkCount.toLocaleString("en-US")}
              </dd>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatCountNoun(
                  summary.publicBenchmarkCount,
                  "redistributable suite",
                  "redistributable suites",
                )}
              </p>
            </div>
          </dl>
        )}
      </section>

      <section aria-labelledby="modalities-heading" className="border-t border-border py-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="modalities-heading" className="text-xl font-semibold tracking-tight text-foreground">
            Browse by modality
          </h2>
          <Link
            href="/models"
            className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            View all models
          </Link>
        </div>

        {!hasPublishedModels ? (
          <p className="mt-4 rounded-lg border border-border bg-muted/40 p-5 text-sm text-muted-foreground">
            {summary === null
              ? "Modalities will appear once the catalog database connection is active."
              : "Verified catalog publication is not active yet. Published modalities will appear here once models are reviewed and promoted."}
          </p>
        ) : (
          <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {summary.modalities.map((mod) => (
              <li key={mod.slug} className="min-w-0">
                <Link
                  href={`/models?modality=${encodeURIComponent(mod.slug)}`}
                  className="pressable hover-surface hover-border flex min-h-14 items-center justify-between gap-3 rounded-lg border border-border bg-background px-4 py-3"
                >
                  <span className="wrap-anywhere min-w-0 font-medium text-foreground">
                    {mod.label}
                  </span>
                  <span className="ui-chip tabular-nums shrink-0 whitespace-nowrap rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {formatCountNoun(mod.modelCount, "model", "models")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {summary && summary.benchmarks.length > 0 && (
        <section aria-labelledby="benchmarks-heading" className="border-t border-border py-8">
          <h2 id="benchmarks-heading" className="text-base font-semibold tracking-tight text-foreground">
            Active redistributable benchmarks
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Results from non-redistributable sources remain excluded from public views by row-level
            security.
          </p>
          <ul className="mt-4 flex flex-wrap gap-2">
            {summary.benchmarks.map((benchmark) => (
              <li
                key={benchmark.slug}
                className="rounded-md border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium text-foreground"
              >
                {benchmark.label}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
