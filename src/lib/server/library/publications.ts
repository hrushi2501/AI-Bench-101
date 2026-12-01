import "server-only";
import { z } from "zod";
import { callService } from "@/lib/server/services/transport";

const identifier = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
const source = z.url({ protocol: /^https$/ });
const entry = z.strictObject({
  slug: identifier,
  title: z.string().min(1).max(100),
  summary: z.string().min(1).max(300),
  version: z.string().min(1).max(80),
  source,
  license: z.string().min(1).nullable(),
  compatibility: z.string().min(1).nullable(),
  kind: z.enum(["skill", "guide", "harness", "integration"]),
  sections: z.array(z.string().min(1).max(2000)).max(12),
});

const publication = z.strictObject({
  id: identifier,
  entries: z.array(entry).max(200).refine(
    (entries) => new Set(entries.map((item) => item.slug)).size === entries.length,
  ),
});

export const libraryName = z.enum(["skills", "coding"]);
export type Library = z.infer<typeof libraryName>;

// Editorial snapshots are reviewed in source control. Add published records only.
const publications = {
  skills: publication.parse({ id: "skills-initial", entries: [] }),
  coding: publication.parse({
    id: "coding-initial",
    entries: [{
      slug: "verify-ai-generated-changes",
      title: "Verify AI-generated changes",
      summary: "Give a coding agent a reproducible task, then review and test the resulting change.",
      version: "1",
      source: "https://docs.github.com/en/pull-requests/reference/pull-request-reviews",
      license: null,
      compatibility: null,
      kind: "guide",
      sections: [
        "Describe the expected behavior, the relevant entry point, and the command that reproduces the issue. Include a small example of the expected result.",
        "Review the diff against that example. Run the focused test and the repository checks that cover affected callers. Record what the checks exercised before merging.",
      ],
    }],
  }),
};

export async function getLibrary(name: Library) {
  if (process.env.BENCH_SERVICE === "web") {
    return publication.parse(await callService("catalog", "/api/internal/v1/catalog", {
      operation: "library",
      library: name,
    }));
  }
  return publications[name];
}
