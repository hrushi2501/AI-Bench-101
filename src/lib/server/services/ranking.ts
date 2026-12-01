import type { z } from "zod";
import type { RecommendationTask, SystemOneScope } from "@/lib/recommendation-tasks";
import { type evidencePacket, resolveProtocol } from "./evidence-contract";

export function rankEvidence(
  { candidates, rows }: z.infer<typeof evidencePacket>,
  task: RecommendationTask,
  evidenceIds: string[],
  scope?: SystemOneScope,
) {
  const targetProtocol = resolveProtocol(task, scope);
  const active = candidates.filter((model) => model.lifecycle === "active");
  const activeVersions = new Set(active.map(({ version }) => version));
  const cohorts = new Map<string, Map<string, (typeof rows)[number]>>();
  if (targetProtocol) {
    for (const row of rows) {
      if (row.protocol !== targetProtocol || row.value === null || !activeVersions.has(row.version)) continue;
      const key = JSON.stringify([row.protocol, row.metric, row.unit, row.higher, row.snapshot, row.date]);
      const cohort = cohorts.get(key) ?? new Map();
      if (!cohort.has(row.version)) cohort.set(row.version, row);
      cohorts.set(key, cohort);
    }
  }
  const cohort = [...cohorts.values()].sort((a, b) => b.size - a.size)[0];
  const ranked = cohort && cohort.size >= 2 ? active.flatMap((model) => {
    const evidence = cohort.get(model.version);
    return evidence ? [{ ...model, evidence }] : [];
  }).sort((a, b) => (Number(b.evidence.value) - Number(a.evidence.value)) * (a.evidence.higher ? 1 : -1)) : [];

  const proposed = evidenceIds.map((id) => ranked.find((model) => model.evidence.id === id));
  const validOrder = proposed.length === ranked.length && proposed.length > 0 &&
    new Set(proposed).size === ranked.length &&
    proposed.every((model, index) => model?.evidence.value === ranked[index].evidence.value);
  const ordered = validOrder ? proposed.filter((model) => model !== undefined) : ranked;
  const mentions = ordered.slice(3).filter((model) => model.evidence.value === ordered[2]?.evidence.value).slice(0, 3);
  const mentionSlugs = new Set(mentions.map((model) => model.slug));
  return {
    method: validOrder && proposed.some((model, index) => model !== ranked[index]) ? "judge" as const : "benchmark" as const,
    picks: ordered.slice(0, 3),
    honorableMentions: mentions,
    otherCompared: ordered.slice(3).filter((model) => !mentionSlugs.has(model.slug)).map(({ slug, name }) => ({ slug, name })),
    unranked: candidates.filter((candidate) => !ordered.some((model) => model.slug === candidate.slug)),
  };
}
