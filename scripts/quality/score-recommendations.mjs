import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const ids = z.array(z.string().min(1));
const reference = z.strictObject({
  id: z.string().min(1),
  shortlist: ids.min(2).max(12),
  expected: z.enum(["rank", "clarify", "unverified_requirements", "insufficient"]),
  pickCount: z.number().int().min(0).max(3),
  acceptable: ids,
  eligibleEvidence: z.record(z.string(), ids.min(1)),
}).refine(({ shortlist, acceptable, eligibleEvidence, expected, pickCount }) =>
  new Set(shortlist).size === shortlist.length &&
  Object.keys(eligibleEvidence).every((model) => shortlist.includes(model)) &&
  new Set(acceptable).size === acceptable.length &&
  acceptable.every((model) => Object.hasOwn(eligibleEvidence, model)) &&
  (expected === "rank" ? pickCount > 0 && acceptable.length >= pickCount : pickCount === 0 && acceptable.length === 0),
);

export const evaluationCases = z.array(reference).min(1).refine((cases) => new Set(cases.map(({ id }) => id)).size === cases.length, "Duplicate case IDs");

const result = z.strictObject({
  id: z.string().min(1),
  outcome: z.enum(["rank", "clarify", "unverified_requirements", "insufficient", "unavailable"]),
  picks: z.array(z.strictObject({ model: z.string(), evidenceId: z.string() })).max(3),
});

const evaluation = z.strictObject({
  datasetId: z.string().min(1),
  publicationId: z.string().min(1),
  judgeVersion: z.string().min(1),
  cases: evaluationCases,
  baseline: z.array(result),
  assisted: z.array(result),
});

export function scoreRecommendations(input) {
  const { datasetId, publicationId, judgeVersion, cases, baseline, assisted } = evaluation.parse(input);
  function score(results) {
    const byId = new Map(results.map((item) => [item.id, item]));
    if (byId.size !== cases.length || results.length !== cases.length) throw new Error("Incomplete or duplicate results");
    const counts = { ranked: 0, rankedPassed: 0, abstention: 0, abstentionPassed: 0, violations: 0 };
    for (const test of cases) {
      const actual = byId.get(test.id);
      if (!actual) throw new Error("Result IDs do not match the reference set");
      const seen = new Set();
      const valid = actual.picks.every(({ model, evidenceId }) => {
        if (seen.has(model) || !test.shortlist.includes(model)) return false;
        seen.add(model);
        return Object.hasOwn(test.eligibleEvidence, model) && test.eligibleEvidence[model].includes(evidenceId);
      });
      if (!valid || (actual.outcome !== "rank" && actual.picks.length)) counts.violations++;
      if (test.expected === "rank") {
        counts.ranked++;
        if (valid && actual.outcome === "rank" && actual.picks.length === test.pickCount &&
          actual.picks.every(({ model }) => test.acceptable.includes(model))) counts.rankedPassed++;
      } else {
        counts.abstention++;
        if (actual.outcome === test.expected && actual.picks.length === 0) counts.abstentionPassed++;
      }
    }
    return counts;
  }
  const deterministic = score(baseline);
  const judged = score(assisted);
  return {
    datasetId, publicationId, judgeVersion, deterministic, judged,
    passes: judged.ranked > 0 && judged.abstention > 0 &&
      judged.violations === 0 && deterministic.violations === 0 &&
      judged.rankedPassed * 10 >= judged.ranked * 9 &&
      judged.rankedPassed >= deterministic.rankedPassed &&
      judged.abstentionPassed === judged.abstention,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error("Usage: node scripts/quality/score-recommendations.mjs <evaluation.json>");
  const report = scoreRecommendations(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(JSON.stringify(report, null, 2));
  if (!report.passes) process.exitCode = 1;
}
