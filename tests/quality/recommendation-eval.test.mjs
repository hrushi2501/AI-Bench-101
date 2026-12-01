import { test } from "node:test";
import assert from "node:assert/strict";
import { bindHeldOutDataset } from "../../scripts/quality/bind-held-out.mjs";
import { buildBindingsFromRows } from "../../scripts/quality/export-evidence-bindings.mjs";
import { scoreRecommendations } from "../../scripts/quality/score-recommendations.mjs";

function fixture() {
  const rows = [
    { id: "rank-1", outcome: "rank", picks: [{ model: "a", evidenceId: "observation-a" }] },
    { id: "clarify-1", outcome: "clarify", picks: [] },
  ];
  return {
    datasetId: "synthetic-test", publicationId: "fixture", judgeVersion: "stub",
    cases: [
      { id: "rank-1", shortlist: ["a", "b"], expected: "rank", pickCount: 1, acceptable: ["a"], eligibleEvidence: { a: ["observation-a"], b: ["observation-b"] } },
      { id: "clarify-1", shortlist: ["a", "b"], expected: "clarify", pickCount: 0, acceptable: [], eligibleEvidence: {} },
    ],
    baseline: structuredClone(rows), assisted: structuredClone(rows),
  };
}

test("QUAL-01 scores rankings and abstentions independently", () => {
  const input = fixture();
  assert.equal(scoreRecommendations(input).passes, true);
  input.assisted[0] = { id: "rank-1", outcome: "clarify", picks: [] };
  const score = scoreRecommendations(input);
  assert.equal(score.judged.abstentionPassed, 1);
  assert.equal(score.judged.rankedPassed, 0);
  assert.equal(score.passes, false);
});

test("QUAL-01 fails unsupported citations and incomplete submission", () => {
  const input = fixture();
  input.assisted[0].picks[0].evidenceId = "different-observation";
  assert.equal(scoreRecommendations(input).judged.violations, 1);
  assert.equal(scoreRecommendations(input).passes, false);
  input.assisted.pop();
  assert.throws(() => scoreRecommendations(input), /Incomplete/);
});

test("QUAL-01 distinguishes a weak choice from an ineligible citation", () => {
  const input = fixture();
  input.assisted[0].picks[0] = { model: "b", evidenceId: "observation-b" };
  const score = scoreRecommendations(input);
  assert.equal(score.judged.violations, 0);
  assert.equal(score.judged.rankedPassed, 0);
  assert.equal(score.passes, false);
});

test("QUAL-01 binds stable observation keys to concrete publication UUIDs and fails on missing or ambiguous keys", () => {
  const portable = {
    datasetId: "portable-test",
    publicationId: "STAGED_PUBLICATION_REQUIRED",
    cases: [
      {
        id: "sys1-1",
        shortlist: ["d1-ultra", "pplx-decider-v1-2"],
        expected: "rank",
        pickCount: 1,
        acceptable: ["pplx-decider-v1-2"],
        eligibleEvidence: {
          "pplx-decider-v1-2": ["obs:systemonebench:pplx-decider-v1.2:all"],
          "d1-ultra": ["obs:systemonebench:d1-ultra:all"],
        },
      },
    ],
  };
  const bound = bindHeldOutDataset(portable, {
    publicationId: "4ec8cb17-11fd-4681-b0fc-0dbfd59fe821:1",
    bindings: {
      "obs:systemonebench:pplx-decider-v1.2:all": "11111111-1111-4111-8111-111111111111",
      "obs:systemonebench:d1-ultra:all": "22222222-2222-4222-8222-222222222222",
    },
  });
  assert.equal(bound.publicationId, "4ec8cb17-11fd-4681-b0fc-0dbfd59fe821:1");
  assert.deepEqual(bound.cases[0].eligibleEvidence["pplx-decider-v1-2"], ["11111111-1111-4111-8111-111111111111"]);

  assert.throws(
    () => bindHeldOutDataset(portable, { publicationId: "pub:1", bindings: { "obs:systemonebench:d1-ultra:all": "22222222-2222-4222-8222-222222222222" } }),
    /Missing evidence binding/,
  );
  assert.throws(
    () => bindHeldOutDataset(portable, {
      publicationId: "pub:1",
      bindings: {
        "obs:systemonebench:pplx-decider-v1.2:all": ["11111111-1111-4111-8111-111111111111", "33333333-3333-4333-8333-333333333333"],
        "obs:systemonebench:d1-ultra:all": "22222222-2222-4222-8222-222222222222",
      },
    }),
    /Ambiguous evidence binding/,
  );

  // Rejects duplicate keys in a single model's eligibleEvidence list and wrong-publication bindings
  const dupPortable = structuredClone(portable);
  dupPortable.cases[0].eligibleEvidence["d1-ultra"].push("obs:systemonebench:d1-ultra:all");
  assert.throws(
    () => bindHeldOutDataset(dupPortable, {
      publicationId: "4ec8cb17-11fd-4681-b0fc-0dbfd59fe821:1",
      bindings: {
        "obs:systemonebench:pplx-decider-v1.2:all": "11111111-1111-4111-8111-111111111111",
        "obs:systemonebench:d1-ultra:all": "22222222-2222-4222-8222-222222222222",
      },
    }),
    /Duplicate evidence key/,
  );

  assert.throws(
    () => bindHeldOutDataset(portable, {
      publicationId: "pub-expected:1",
      bindings: {
        publicationId: "pub-other:1",
        bindings: {
          "obs:systemonebench:pplx-decider-v1.2:all": "11111111-1111-4111-8111-111111111111",
          "obs:systemonebench:d1-ultra:all": "22222222-2222-4222-8222-222222222222",
        },
      },
    }),
    /Wrong publication in bindings/,
  );

  assert.throws(
    () => buildBindingsFromRows("pub:1", [
      { result_id: "11111111-1111-4111-8111-111111111111", benchmark_version_slug: "system-one-bench-2026-11-11", protocol_slug: "protocol:systemonebench:text:hosted", model_version_slug: "d1-ultra", metric_slug: "system_one_index" },
      { result_id: "22222222-2222-4222-8222-222222222222", benchmark_version_slug: "system-one-bench-2026-11-11", protocol_slug: "protocol:systemonebench:text:hosted", model_version_slug: "d1-ultra", metric_slug: "system_one_index" },
    ]),
    /Duplicate\/ambiguous observation key/,
  );
});
