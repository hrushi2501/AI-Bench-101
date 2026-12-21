import { describe, expect, it } from "vitest";
import { recommend } from "@/lib/server/services/recommendations";

const readerUrl = process.env.BENCH_TEST_DATABASE_URL;

describe.skipIf(!readerUrl)("System One disposable Postgres citation trace", () => {
  it("compares the same shortlist on Overall vs French and returns distinct protocol citations", async () => {
    process.env.DATABASE_URL = readerUrl;
    process.env.CATALOG_SNAPSHOT_LIST = "1";
    process.env.BENCH_SERVICE = "";
    process.env.JUDGE_CHAT_URL = "";

    const shortlist = ["d1-ultra", "pplx-decider-v1-2", "clef", "gpt-6-luna-decisions"];
    const req = (scope: "overall" | "french") =>
      new Request("http://localhost/api/recommendations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: `Compare System One decision models (${scope})`,
          models: shortlist,
          task: "decision_accuracy_calibration",
          scope,
        }),
      });

    const overallRes = await recommend(req("overall"));
    const frenchRes = await recommend(req("french"));
    expect(overallRes.status).toBe(200);
    expect(frenchRes.status).toBe(200);

    const overall = await overallRes.json();
    const french = await frenchRes.json();

    expect(overall.status).toBe("results");
    expect(overall.scope).toBe("overall");
    expect(overall.picks.length).toBeGreaterThanOrEqual(2);
    expect(overall.picks.every((p: { evidence: { protocol: string } }) => p.evidence.protocol === "protocol:systemonebench:text:hosted")).toBe(true);

    expect(french.status).toBe("results");
    expect(french.scope).toBe("french");
    expect(french.picks.length).toBeGreaterThanOrEqual(2);
    expect(french.picks.every((p: { evidence: { protocol: string } }) => p.evidence.protocol === "protocol:systemonebench:text:hosted:lang:fr")).toBe(true);

    expect(overall.publicationId).toBe(french.publicationId);
    console.log("TRACE_OVERALL=" + JSON.stringify(overall));
    console.log("TRACE_FRENCH=" + JSON.stringify(french));
  });
});
