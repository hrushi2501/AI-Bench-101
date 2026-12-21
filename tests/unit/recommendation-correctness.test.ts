import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { type evidencePacket, protocols, systemOneProtocols } from "@/lib/server/services/evidence-contract";
import type { SystemOneScope } from "@/lib/recommendation-tasks";
import { getRecommendationEvidence } from "@/lib/server/services/evidence";
import { rankEvidence } from "@/lib/server/services/ranking";
import { recommend } from "@/lib/server/services/recommendations";

vi.mock("@/lib/server/services/evidence", () => ({ getRecommendationEvidence: vi.fn() }));

type Packet = z.infer<typeof evidencePacket>;
type Candidate = Packet["candidates"][number];
type Observation = Packet["rows"][number];

const task = "function_tool_calling";
const candidates: Candidate[] = ["alpha", "beta", "gamma", "delta", "epsilon"].map((slug) => ({
  slug,
  name: slug,
  version: `${slug}-v1`,
  lifecycle: "active",
}));

function observation(candidate: Candidate, index: number, value: string | null): Observation {
  return {
    id: `1af46952-849e-411a-a277-2982ed7c050${index}`,
    version: candidate.version,
    protocol: protocols[task],
    metric: "accuracy",
    value,
    unit: "pct",
    higher: true,
    date: "2026-04-01",
    snapshot: "c625ab3e-05a5-4308-a23f-72155ea74e89",
    source: "https://publisher.example/results",
    attribution: "Fixture",
  };
}

function request(models: string[], prompt: string, selectedTask: string | null = task) {
  return new Request("http://localhost/api/recommendations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, models, task: selectedTask ?? undefined }),
  });
}

describe("REC-01 benchmark comparison", () => {
  it.each([
    { higher: true, expected: ["beta", "alpha"] },
    { higher: false, expected: ["alpha", "beta"] },
  ])("sorts finite readings with higher-is-better set to $higher", ({ higher, expected }) => {
    const active = candidates.slice(0, 3);
    const rows = ["0", "8", null].map((value, index) => ({
      ...observation(active[index], index, value),
      higher,
    }));
    const result = rankEvidence({ publicationId: "fixture", candidates: active, rows }, task, []);
    expect(result.picks.map(({ slug }) => slug)).toEqual(expected);
    expect(result.unranked.map(({ slug }) => slug)).toEqual(["gamma"]);
  });

  it.each([
    ["protocol", protocols.long_running_reliability_recovery],
    ["unit", "seconds"],
    ["higher", false],
    ["metric", "latency"],
    ["date", "2026-04-02"],
    ["snapshot", "657e175c-1da0-4d81-bb77-d9e92b31e459"],
  ] as const)("keeps observations with a different %s out of a comparable cohort", (key, value) => {
    const selected = candidates.slice(0, 2);
    const rows = [observation(selected[0], 0, "90"), { ...observation(selected[1], 1, "80"), [key]: value }];
    const result = rankEvidence({ publicationId: "fixture", candidates: selected, rows }, task, []);
    expect(result.picks).toEqual([]);
    expect(result.unranked).toEqual(selected);
  });

  it("does not count a deprecated or unselected release towards cohort coverage", () => {
    const selected: Candidate[] = [candidates[0], { ...candidates[1], lifecycle: "deprecated" }, candidates[2]];
    const rows = [
      observation(selected[0], 0, "80"),
      observation(selected[1], 1, "90"),
      observation(candidates[3], 3, "100"),
    ];
    const result = rankEvidence({ publicationId: "fixture", candidates: selected, rows }, task, []);
    expect(result.picks).toEqual([]);
    expect(result.unranked).toEqual(selected);
  });

  it("allows tie-breaks and gives a cited honorable mention only to a cutoff tie", () => {
    const rows = ["9", "8", "7", "7", "6"].map((value, index) => observation(candidates[index], index, value));
    const packet = { publicationId: "fixture", candidates, rows };
    const result = rankEvidence(packet, task, [rows[0], rows[1], rows[3], rows[2], rows[4]].map(({ id }) => id));
    expect(result.method).toBe("judge");
    expect(result.picks.map(({ slug }) => slug)).toEqual(["alpha", "beta", "delta"]);
    expect(result.honorableMentions).toMatchObject([{ slug: "gamma", evidence: { id: rows[2].id, source: rows[2].source } }]);
    expect(result.otherCompared).toEqual([{ slug: "epsilon", name: "epsilon" }]);
  });

  it.each(["unobserved", "duplicate", "reversed"] as const)("ignores a judge proposal that is %s", (proposal) => {
    const selected = candidates.slice(0, 2);
    const rows = [observation(selected[0], 0, "90"), observation(selected[1], 1, "80")];
    const ids = {
      unobserved: [rows[0].id, "not-an-observation"],
      duplicate: [rows[0].id, rows[0].id],
      reversed: [rows[1].id, rows[0].id],
    };
    const result = rankEvidence({ publicationId: "fixture", candidates: selected, rows }, task, ids[proposal]);
    expect(result.method).toBe("benchmark");
    expect(result.picks.map(({ evidence }) => evidence.id)).toEqual(rows.map(({ id }) => id));
  });
});

describe("REC-01 recommendation boundary", () => {
  beforeEach(() => {
    vi.stubEnv("BENCH_SERVICE", "");
    vi.stubEnv("JUDGE_CHAT_URL", "");
    vi.mocked(getRecommendationEvidence).mockReset();
    vi.mocked(getRecommendationEvidence).mockImplementation(async (models) => ({
      publicationId: "fixture",
      candidates: models.map((slug) => ({ slug, name: slug, version: `${slug}-v1`, lifecycle: "active" })),
      rows: [],
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([[1, 400], [2, 200], [12, 200], [13, 400]])("handles %i selected models with status %i", async (size, status) => {
    const models = Array.from({ length: size }, (_, index) => `model-${index}`);
    expect((await recommend(request(models, "Choose a model"))).status).toBe(status);
    expect(vi.mocked(getRecommendationEvidence)).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it.each([[0, 400], [1, 200], [4000, 200], [4001, 400]])("handles a %i-character prompt with status %i", async (length, status) => {
    expect((await recommend(request(["alpha", "beta"], "a".repeat(length)))).status).toBe(status);
  });

  it.each([{ labels: ["alpha"] }, { labels: ["alpha", "gamma"] }, { labels: ["alpha", "alpha"] }])(
    "rejects a packet whose candidates do not match the user's requested models ($labels)",
    async ({ labels }) => {
      vi.mocked(getRecommendationEvidence).mockResolvedValueOnce({
        publicationId: "fixture",
        candidates: labels.flatMap((label) => candidates.filter(({ slug }) => slug === label)),
        rows: [],
      });
      const response = await recommend(request(["alpha", "beta"], "Choose a model for tool calls"));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "One or more selected models are unavailable." });
    },
  );

  it.each([
    { selectedTask: task, expected: { status: "results", method: "benchmark", picks: [{ slug: "alpha" }, { slug: "beta" }] } },
    { selectedTask: null, expected: { status: "choose_task" } },
  ])("labels the fallback when the judge is unavailable and task is $selectedTask", async ({ selectedTask, expected }) => {
    vi.stubEnv("JUDGE_CHAT_URL", "https://judge.example/chat");
    vi.stubEnv("JUDGE_API_KEY", "fixture-token");
    vi.stubEnv("JUDGE_MODEL", "fixture-model");
    const judge = vi.fn().mockResolvedValue(Response.json({}, { status: 503 }));
    vi.stubGlobal("fetch", judge);
    const selected = candidates.slice(0, 2);
    vi.mocked(getRecommendationEvidence).mockResolvedValueOnce({
      publicationId: "fixture",
      candidates: selected,
      rows: [observation(selected[0], 0, "90"), observation(selected[1], 1, "80")],
    });
    const response = await recommend(request(["alpha", "beta"], "Choose a model for tool calls", selectedTask));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject(expected);
    expect(judge).toHaveBeenCalledOnce();
  });
});

describe("System One scoped recommendations", () => {
  const sysCandidates: Candidate[] = ["d1-ultra", "gemini-decision-1"].map((slug) => ({
    slug,
    name: slug,
    version: slug,
    lifecycle: "active",
  }));

  function sysObservation(candidate: Candidate, scope: SystemOneScope, value: string, index: number): Observation {
    return {
      id: `2af46952-849e-411a-a277-2982ed7c050${index}`,
      version: candidate.version,
      protocol: systemOneProtocols[scope] as Observation["protocol"],
      metric: "system_one_index",
      value,
      unit: "0-100",
      higher: true,
      date: "2026-10-25",
      snapshot: "c625ab3e-05a5-4308-a23f-72155ea74e89",
      source: "https://systemonebench.dev/",
      attribution: "System One Bench",
    };
  }

  function sysRequest(body: Record<string, unknown>) {
    return new Request("http://localhost/api/recommendations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  beforeEach(() => {
    vi.stubEnv("BENCH_SERVICE", "");
    vi.stubEnv("JUDGE_CHAT_URL", "");
    vi.mocked(getRecommendationEvidence).mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ["overall", "protocol:systemonebench:text:hosted"],
    ["english", "protocol:systemonebench:text:hosted:lang:en"],
    ["french", "protocol:systemonebench:text:hosted:lang:fr"],
    ["arabic", "protocol:systemonebench:text:hosted:lang:ar"],
  ] as const)("maps scope %s to %s and preserves scope in results", async (scope, expectedProtocol) => {
    const rows = [
      sysObservation(sysCandidates[0], scope, "82.9", 0),
      sysObservation(sysCandidates[1], scope, "85.1", 1),
    ];
    vi.mocked(getRecommendationEvidence).mockResolvedValueOnce({
      publicationId: "pub-1:1",
      candidates: sysCandidates,
      rows,
    });
    const response = await recommend(sysRequest({
      prompt: "Compare decision models",
      models: ["d1-ultra", "gemini-decision-1"],
      task: "decision_accuracy_calibration",
      scope,
    }));
    expect(response.status).toBe(200);
    expect(vi.mocked(getRecommendationEvidence)).toHaveBeenCalledWith(
      ["d1-ultra", "gemini-decision-1"],
      expectedProtocol,
    );
    const body = await response.json();
    expect(body).toMatchObject({
      status: "results",
      task: "decision_accuracy_calibration",
      scope,
      method: "benchmark",
      picks: [
        { slug: "gemini-decision-1", evidence: { protocol: expectedProtocol, id: rows[1].id } },
        { slug: "d1-ultra", evidence: { protocol: expectedProtocol, id: rows[0].id } },
      ],
    });
  });

  it.each([
    { scope: undefined },
    { scope: "spanish" },
    { scope: "" },
  ])("rejects missing or invalid scope ($scope) for System One", async ({ scope }) => {
    const response = await recommend(sysRequest({
      prompt: "Compare decision models",
      models: ["d1-ultra", "gemini-decision-1"],
      task: "decision_accuracy_calibration",
      ...(scope !== undefined ? { scope } : {}),
    }));
    expect(response.status).toBe(400);
    expect(vi.mocked(getRecommendationEvidence)).not.toHaveBeenCalled();
  });

  it("produces different winners across Overall vs French without mixing slices", () => {
    const overallRows = [
      sysObservation(sysCandidates[0], "overall", "82.9", 0),
      sysObservation(sysCandidates[1], "overall", "85.1", 1),
    ];
    const frenchRows = [
      sysObservation(sysCandidates[0], "french", "83.33", 2),
      sysObservation(sysCandidates[1], "french", "80.10", 3),
    ];
    const packet = { publicationId: "pub-1:1", candidates: sysCandidates, rows: [...overallRows, ...frenchRows] };

    const overallResult = rankEvidence(packet, "decision_accuracy_calibration", [], "overall");
    const frenchResult = rankEvidence(packet, "decision_accuracy_calibration", [], "french");

    expect(overallResult.picks[0].slug).toBe("gemini-decision-1");
    expect(overallResult.picks[0].evidence.protocol).toBe(systemOneProtocols.overall);
    expect(frenchResult.picks[0].slug).toBe("d1-ultra");
    expect(frenchResult.picks[0].evidence.protocol).toBe(systemOneProtocols.french);
  });

  it("cannot borrow rows from another slice when selected slice has partial coverage", () => {
    const rows = [
      sysObservation(sysCandidates[0], "french", "83.33", 0),
      sysObservation(sysCandidates[1], "overall", "85.10", 1),
    ];
    const result = rankEvidence(
      { publicationId: "pub-1:1", candidates: sysCandidates, rows },
      "decision_accuracy_calibration",
      [],
      "french",
    );
    expect(result.picks).toEqual([]);
    expect(result.unranked).toEqual(sysCandidates);
  });

  it("prevents judge from citing another scope or adding an unselected model and keeps scope on fallback", async () => {
    vi.stubEnv("JUDGE_CHAT_URL", "https://judge.example/chat");
    vi.stubEnv("JUDGE_API_KEY", "fixture-token");
    vi.stubEnv("JUDGE_MODEL", "fixture-model");

    const frenchRows = [
      sysObservation(sysCandidates[0], "french", "83.33", 0),
      sysObservation(sysCandidates[1], "french", "80.10", 1),
    ];
    const otherScopeRow = sysObservation(sysCandidates[1], "overall", "99.00", 2);
    const judgeFetch = vi.fn().mockResolvedValue(Response.json({
      choices: [{
        message: {
          content: JSON.stringify({
            task: "decision_accuracy_calibration",
            hasUnverifiedRequirements: false,
            evidenceIds: [otherScopeRow.id, frenchRows[0].id],
          }),
        },
      }],
    }));
    vi.stubGlobal("fetch", judgeFetch);
    vi.mocked(getRecommendationEvidence).mockResolvedValueOnce({
      publicationId: "pub-1:1",
      candidates: sysCandidates,
      rows: [...frenchRows, otherScopeRow],
    });

    const response = await recommend(sysRequest({
      prompt: "Compare decision models in French",
      models: ["d1-ultra", "gemini-decision-1"],
      task: "decision_accuracy_calibration",
      scope: "french",
    }));
    expect(response.status).toBe(200);
    const judgeBody = JSON.parse(String(judgeFetch.mock.calls[0][1]?.body));
    const userPayload = JSON.parse(judgeBody.messages[1].content);
    expect(userPayload.evidence.every((item: { protocol: string }) => item.protocol === systemOneProtocols.french)).toBe(true);

    const body = await response.json();
    expect(body).toMatchObject({
      status: "results",
      task: "decision_accuracy_calibration",
      scope: "french",
      method: "benchmark",
      picks: [
        { slug: "d1-ultra", evidence: { id: frenchRows[0].id, protocol: systemOneProtocols.french } },
        { slug: "gemini-decision-1", evidence: { id: frenchRows[1].id, protocol: systemOneProtocols.french } },
      ],
    });
  });
});
