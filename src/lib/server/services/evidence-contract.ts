import { z } from "zod";
import type { RecommendationTask, SystemOneScope } from "@/lib/recommendation-tasks";
import { protocolSlug, slug } from "@/lib/server/validate";

export const protocols = {
  function_tool_calling: "bfcl-v4-2026-04-standard",
  long_running_reliability_recovery: "lmarena-agent-capability-2026-11-standard",
} as const;

export const systemOneProtocols: Record<SystemOneScope, string> = {
  overall: "protocol:systemonebench:text:hosted",
  english: "protocol:systemonebench:text:hosted:lang:en",
  french: "protocol:systemonebench:text:hosted:lang:fr",
  arabic: "protocol:systemonebench:text:hosted:lang:ar",
};

export const allowedProtocols = [
  ...Object.values(protocols),
  ...Object.values(systemOneProtocols),
] as const;

export function resolveProtocol(
  task: RecommendationTask,
  scope?: SystemOneScope,
): string | null {
  if (task === "decision_accuracy_calibration") {
    return scope ? systemOneProtocols[scope] : null;
  }
  return protocols[task];
}

export const evidencePacket = z.object({
  publicationId: z.string().min(1).max(128),
  candidates: z.array(z.object({
    slug,
    name: z.string(),
    version: slug,
    lifecycle: z.enum(["active", "deprecated", "shut_down"]),
  })).max(12),
  rows: z.array(z.object({
    id: z.uuid(),
    version: slug,
    protocol: protocolSlug.pipe(z.enum(allowedProtocols)),
    metric: slug,
    value: z.string().regex(/^-?\d+(?:\.\d+)?$/).nullable(),
    unit: z.string(),
    higher: z.boolean(),
    date: z.iso.date(),
    snapshot: z.uuid(),
    source: z.url({ protocol: /^https?$/ }),
    attribution: z.string(),
  })).max(288),
});
