"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { recommendationTasks, systemOneScopes, type SystemOneScope } from "@/lib/recommendation-tasks";

type Catalog = { models: { slug: string; name: string; lifecycleStatus: string }[]; nextCursor: string | null };
type Result = {
  status: "choose_task" | "unverified_requirements" | "results";
  task?: keyof typeof recommendationTasks;
  scope?: SystemOneScope;
  method?: "judge" | "benchmark";
  picks?: { slug: string; name: string; evidence: {
    id: string; metric: string; value: string; unit: string; protocol: string; date: string; source: string; attribution: string;
  } }[];
  honorableMentions?: Result["picks"];
  otherCompared?: { slug: string; name: string }[];
  unranked?: { slug: string; name: string; lifecycle: string }[];
};

export function RecommendationForm() {
  const [catalog, setCatalog] = useState<Catalog>({ models: [], nextCursor: null });
  const [shortlist, setShortlist] = useState<Catalog["models"]>([]);
  const selected = shortlist.map((model) => model.slug);
  const [search, setSearch] = useState("");
  const [selectedTask, setSelectedTask] = useState("");
  const [selectedScope, setSelectedScope] = useState<SystemOneScope | "">("overall");
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/catalog/models?${new URLSearchParams(search.trim() ? { q: search.trim() } : {})}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const page: Catalog = await response.json();
        if (!controller.signal.aborted) setCatalog(page);
      } catch {
        if (!controller.signal.aborted) setError("Could not search models. Try again.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search]);

  async function loadMore() {
    if (!catalog.nextCursor) return;
    setLoadingMore(true);
    setError("");
    try {
      const term = search.trim();
      const query = new URLSearchParams({ cursor: catalog.nextCursor });
      if (term) query.set("q", term);
      const response = await fetch(`/api/catalog/models?${query}`);
      if (response.status === 409) {
        query.delete("cursor");
        const first = await fetch(`/api/catalog/models?${query}`);
        if (!first.ok) throw new Error();
        setCatalog(await first.json() as Catalog);
        return;
      }
      if (!response.ok) throw new Error();
      const page: Catalog = await response.json();
      setCatalog({ models: [...catalog.models, ...page.models], nextCursor: page.nextCursor });
    } catch {
      setError("Could not load more models. Try again.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const taskValue = form.get("task") || undefined;
      const scopeValue = taskValue === "decision_accuracy_calibration" ? (form.get("scope") || undefined) : undefined;
      const response = await fetch("/api/recommendations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: form.get("prompt"),
          models: selected,
          task: taskValue,
          ...(scopeValue ? { scope: scopeValue } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Try again in a moment.");
      setResult(data);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not get recommendations.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={submit} className="mt-6 grid gap-5">
        <label className="grid gap-2">
          Describe the task
          <textarea name="prompt" required maxLength={4000} rows={4} className="rounded border bg-background p-3" />
          <span className="text-sm text-muted-foreground">The configured AI provider receives your task description. The pilot covers tool calling and agent reliability.</span>
        </label>
        <label className="grid gap-2">
          Task category
          <select name="task" value={selectedTask} onChange={(event) => setSelectedTask(event.target.value)} className="rounded border bg-background p-2">
            <option value="">Identify the task automatically</option>
            {Object.entries(recommendationTasks).map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
          </select>
        </label>
        {selectedTask === "decision_accuracy_calibration" && (
          <label className="grid gap-2">
            System One scope
            <select name="scope" required value={selectedScope} onChange={(event) => setSelectedScope(event.target.value as SystemOneScope)} className="rounded border bg-background p-2">
              {Object.entries(systemOneScopes).map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
            </select>
          </label>
        )}
        <fieldset className="grid gap-2">
          <legend>Select 2–12 models ({selected.length} selected)</legend>
          <input aria-label="Search models" placeholder="Search models" value={search} maxLength={80} disabled={loadingMore} onChange={(event) => { setError(""); setCatalog({ models: [], nextCursor: null }); setSearch(event.target.value); }} className="rounded border bg-background p-2" />
          {loading && <p role="status">Searching models…</p>}
          <div className="grid max-h-56 gap-1 overflow-y-auto rounded border p-2 sm:grid-cols-2">
            {[...shortlist, ...catalog.models.filter((model) => !selected.includes(model.slug))].map((model) => (
              <label key={model.slug} className="flex min-h-9 items-center gap-2">
                <input type="checkbox" checked={selected.includes(model.slug)} disabled={selected.length >= 12 && !selected.includes(model.slug)}
                  onChange={(event) => setShortlist(event.target.checked ? [...shortlist, model] : shortlist.filter((item) => item.slug !== model.slug))} />
                {model.name}
              </label>
            ))}
          </div>
          {catalog.nextCursor && <button type="button" onClick={loadMore} disabled={loading || loadingMore} className="justify-self-start rounded border px-3 py-2">{loadingMore ? "Loading…" : "Load more models"}</button>}
        </fieldset>
        <button className="justify-self-start rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" disabled={busy || selected.length < 2}>
          {busy ? "Comparing…" : "Compare models"}
        </button>
      </form>
      <div className="mt-6" aria-live="polite">
        {error && <p role="alert">{error}</p>}
        {result?.status === "choose_task" && <p>Choose a supported task category to continue.</p>}
        {result?.status === "unverified_requirements" && <p>The pilot cannot verify one or more requirements in this task.</p>}
        {result?.status === "results" && (
          <section className="grid gap-3">
            <h2 className="text-xl font-semibold">
              {result.task && recommendationTasks[result.task]}
              {result.scope ? ` · ${systemOneScopes[result.scope]}` : ""}
            </h2>
            <p>{result.picks?.length ? (result.method === "judge" ? "Benchmark ordering with AI tie-breaking" : "Benchmark ordering") : "The selected models lack a shared benchmark with comparable evidence."}</p>
            {[...result.picks ?? [], ...result.honorableMentions ?? []].map(({ slug, name, evidence }, index) => (
              <details key={slug} className="rounded border p-3">
                <summary className="cursor-pointer">{index < (result.picks?.length ?? 0) ? `${index + 1}.` : "Honorable mention ·"} {name}</summary>
                <p className="mt-2">
                  This model has a published result on the shared task benchmark. It scored {evidence.value} {evidence.unit} under {evidence.protocol}
                  {result.scope ? ` (${systemOneScopes[result.scope]} scope)` : ""} on {evidence.date}.
                </p>
                <p>Observation ID: <code>{evidence.id}</code>. The result applies to the benchmark setup shown here.</p>
                <p className="mt-2"><a className="underline" href={evidence.source}>Benchmark source</a> · <Link className="underline" href={`/models/${slug}`}>Model profile</Link></p>
              </details>
            ))}
            {!!result.otherCompared?.length && <p>Other compared models: {result.otherCompared.map((model) => model.name).join(", ")}</p>}
            {result.unranked?.map((model) => <p key={model.slug}>{model.name} · {model.lifecycle === "active" ? "Insufficient comparable evidence" : "Inactive model"}</p>)}
          </section>
        )}
      </div>
    </>
  );
}
