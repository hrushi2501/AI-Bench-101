import { ChevronLeft, ChevronRight, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CatalogCursorError } from "@/lib/server/catalog-cursor";
import {
  ACCESS_TYPE_LABELS,
  ACCESS_TYPES,
  type CatalogListQuery,
  catalogListQuerySchema,
  type CatalogModelItem,
  type CatalogSummary,
  DEFAULT_CATALOG_LIMIT,
  formatCountNoun,
  formatParameterSummary,
  formatTokenCount,
  getCatalogSummary,
  getModalityLabel,
  getProviderLabel,
  LIFECYCLE_STATUS_LABELS,
  type LifecycleStatus,
  listCatalogModels,
  LOCAL_16GB_TIER_LABELS,
  LOCAL_16GB_TIERS,
  type Local16gbTier,
  type AccessType,
} from "@/lib/server/catalog";

export const metadata = { title: "Models" };

type ModelsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function parseModelsSearchParams(raw: Record<string, string | string[] | undefined>): {
  query: CatalogListQuery;
  hasInvalidParams: boolean;
} {
  const cleaned: Record<string, string> = {};
  let hasInvalid = false;

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      hasInvalid = true;
      continue;
    }
    const trimmed = value.trim();
    if (trimmed === "") {
      // HTML <select> "All" options submit empty strings; strip cleanly.
      continue;
    }
    cleaned[key] = trimmed;
  }

  if (hasInvalid) {
    return { query: { limit: DEFAULT_CATALOG_LIMIT }, hasInvalidParams: true };
  }

  const parsed = catalogListQuerySchema.safeParse(cleaned);
  if (!parsed.success) {
    return { query: { limit: DEFAULT_CATALOG_LIMIT }, hasInvalidParams: true };
  }

  return {
    query: {
      ...parsed.data,
      limit: parsed.data.limit ?? DEFAULT_CATALOG_LIMIT,
    },
    hasInvalidParams: false,
  };
}

function buildModelsHref(params: {
  q?: string;
  modality?: string;
  provider?: string;
  access?: AccessType;
  local16gb?: Local16gbTier;
  cursor?: string;
  limit?: number;
}): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.modality) sp.set("modality", params.modality);
  if (params.provider) sp.set("provider", params.provider);
  if (params.access) sp.set("access", params.access);
  if (params.local16gb) sp.set("local16gb", params.local16gb);
  if (params.cursor) sp.set("cursor", params.cursor);
  if (params.limit && params.limit !== DEFAULT_CATALOG_LIMIT) {
    sp.set("limit", String(params.limit));
  }
  const qs = sp.toString();
  return qs ? `/models?${qs}` : "/models";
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

async function loadDirectoryData(query: CatalogListQuery): Promise<{
  ok: true;
  models: CatalogModelItem[];
  nextCursor: string | null;
  summary: CatalogSummary;
} | {
  ok: false;
}> {
  try {
    const [page, summary] = await Promise.all([listCatalogModels(query), getCatalogSummary()]);
    return {
      ok: true,
      models: page.models,
      nextCursor: page.nextCursor,
      summary,
    };
  } catch (error) {
    if (error instanceof CatalogCursorError && query.cursor) {
      redirect(buildModelsHref({ ...query, cursor: undefined }));
    }
    return { ok: false };
  }
}

export default async function ModelsPage({ searchParams }: ModelsPageProps) {
  const rawParams = await searchParams;
  const { query, hasInvalidParams } = parseModelsSearchParams(rawParams);
  const data = await loadDirectoryData(query);

  const hasActiveFilters = Boolean(
    query.modality || query.provider || query.access || query.local16gb || query.cursor,
  );

  const modalityOptions = data.ok ? [...data.summary.modalities] : [];
  if (query.modality && !modalityOptions.some((m) => m.slug === query.modality)) {
    modalityOptions.push({
      slug: query.modality,
      label: getModalityLabel(query.modality),
      modelCount: 0,
    });
  }

  const providerOptions = data.ok ? [...data.summary.providers] : [];
  if (query.provider && !providerOptions.some((p) => p.slug === query.provider)) {
    providerOptions.push({
      slug: query.provider,
      name: getProviderLabel(query.provider),
    });
  }

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Model directory
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            Published models ordered alphabetically with keyset pagination, licensing status, and
            16 GB local screening tiers.
          </p>
        </div>
        {data.ok && (
          <p aria-live="polite" className="tabular-nums shrink-0 text-sm text-muted-foreground">
            {formatCountNoun(data.models.length, "model shown", "models shown")}
          </p>
        )}
      </div>

      {hasInvalidParams && (
        <div
          role="status"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <span>Some URL filter parameters were invalid and have been ignored.</span>
          <Link
            href="/models"
            className="font-medium underline underline-offset-4 hover:text-amber-800"
          >
            Reset filters
          </Link>
        </div>
      )}

      <section aria-labelledby="filters-heading" className="mt-6 rounded-lg border border-border bg-background p-4 sm:p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
          <h2 id="filters-heading">Filter models</h2>
        </div>

        <form method="GET" action="/models" className="mt-4 space-y-4">
          {query.limit && query.limit !== DEFAULT_CATALOG_LIMIT && (
            <input type="hidden" name="limit" value={String(query.limit)} />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0">
              <label htmlFor="filter-modality" className="block text-xs font-medium text-muted-foreground">
                Modality
              </label>
              <select
                id="filter-modality"
                name="modality"
                defaultValue={query.modality ?? ""}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-foreground"
              >
                <option value="">All modalities</option>
                {modalityOptions.map((mod) => (
                  <option key={mod.slug} value={mod.slug}>
                    {mod.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="filter-provider" className="block text-xs font-medium text-muted-foreground">
                Provider
              </label>
              <select
                id="filter-provider"
                name="provider"
                defaultValue={query.provider ?? ""}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-foreground"
              >
                <option value="">All providers</option>
                {providerOptions.map((provider) => (
                  <option key={provider.slug} value={provider.slug}>
                    {provider.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="filter-access" className="block text-xs font-medium text-muted-foreground">
                Access type
              </label>
              <select
                id="filter-access"
                name="access"
                defaultValue={query.access ?? ""}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-foreground"
              >
                <option value="">All access types</option>
                {ACCESS_TYPES.map((accessType) => (
                  <option key={accessType} value={accessType}>
                    {ACCESS_TYPE_LABELS[accessType]}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="filter-local16gb" className="block text-xs font-medium text-muted-foreground">
                16 GB local screening
              </label>
              <select
                id="filter-local16gb"
                name="local16gb"
                defaultValue={query.local16gb ?? ""}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-foreground"
              >
                <option value="">All memory tiers</option>
                {LOCAL_16GB_TIERS.map((tier) => (
                  <option key={tier} value={tier}>
                    {LOCAL_16GB_TIER_LABELS[tier]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="pressable inline-flex min-h-11 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            >
              Apply filters
            </button>
            {hasActiveFilters && (
              <Link
                href="/models"
                className="pressable hover-surface inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
              >
                <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                Clear filters
              </Link>
            )}
          </div>
        </form>
      </section>

      {!data.ok ? (
        <section
          role="status"
          className="mt-8 rounded-lg border border-border bg-muted/40 p-6 text-sm text-muted-foreground"
        >
          <p className="font-medium text-foreground">Catalog temporarily unavailable</p>
          <p className="mt-1">
            We could not load published models right now. Please try again shortly.
          </p>
        </section>
      ) : data.models.length === 0 ? (
        <section className="mt-8 rounded-lg border border-border bg-muted/30 p-6">
          <h2 className="text-base font-semibold text-foreground">No matching models</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {hasActiveFilters
              ? "No published models matched the selected filters or pagination cursor."
              : "Model results will appear after the verified catalog is published."}
          </p>
          {hasActiveFilters && (
            <Link
              href="/models"
              className="pressable hover-surface mt-4 inline-flex min-h-11 items-center rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
            >
              Reset filters
            </Link>
          )}
        </section>
      ) : (
        <>
          <ul className="mt-6 divide-y divide-border rounded-lg border border-border bg-background">
            {data.models.map((model) => (
              <li key={model.slug} className="min-w-0 p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <Link
                      href={`/models/${encodeURIComponent(model.slug)}`}
                      className="wrap-anywhere text-lg font-semibold tracking-tight text-foreground underline-offset-4 hover:underline"
                    >
                      {model.name}
                    </Link>
                    <p className="wrap-anywhere mt-1 text-sm text-muted-foreground">
                      {model.provider} · {model.modalityLabel} ·{" "}
                      <span className="font-mono text-xs">{model.version}</span>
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

                <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border/70 pt-3 text-sm sm:grid-cols-3">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Context window</dt>
                    <dd className="tabular-nums mt-0.5 font-medium text-foreground">
                      {formatTokenCount(model.contextWindow)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Max output</dt>
                    <dd className="tabular-nums mt-0.5 font-medium text-foreground">
                      {formatTokenCount(model.maxOutputTokens)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Parameters</dt>
                    <dd className="tabular-nums mt-0.5 font-medium text-foreground">
                      {formatParameterSummary(model.totalParamsB, model.activeParamsB)}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <nav
            aria-label="Pagination"
            className="mt-6 flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              {query.cursor !== undefined && (
                <Link
                  href={buildModelsHref({
                    q: query.q,
                    modality: query.modality,
                    provider: query.provider,
                    access: query.access,
                    local16gb: query.local16gb,
                    limit: query.limit,
                  })}
                  className="pressable hover-surface inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                >
                  <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                  First page
                </Link>
              )}
            </div>

            <div>
              {data.nextCursor !== null && (
                <Link
                  href={buildModelsHref({
                    q: query.q,
                    modality: query.modality,
                    provider: query.provider,
                    access: query.access,
                    local16gb: query.local16gb,
                    cursor: data.nextCursor,
                    limit: query.limit,
                  })}
                  className="pressable hover-surface inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                >
                  Next page
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>
              )}
            </div>
          </nav>
        </>
      )}
    </main>
  );
}
