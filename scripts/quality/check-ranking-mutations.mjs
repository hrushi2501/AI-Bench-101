import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const workspace = mkdtempSync(join(tmpdir(), "bench-mutation-"));
const ranking = "src/lib/server/services/ranking.ts";
const mutations = [
  { name: "reverse metric direction", from: "(a.evidence.higher ? 1 : -1)", to: "(a.evidence.higher ? -1 : 1)", test: "sorts finite readings" },
  { name: "treat missing evidence as zero", from: " || row.value === null", to: "", test: "sorts finite readings" },
  { name: "allow mismatched units", from: "row.metric, row.unit, row.higher", to: "row.metric, row.higher", test: "a different unit" },
];

try {
  for (const path of ["src", "tests/unit/recommendation-correctness.test.ts", "drizzle", "vitest.config.mts", "tsconfig.json", "package.json"]) {
    cpSync(path, join(workspace, path), { recursive: true });
  }
  symlinkSync(resolve("node_modules"), join(workspace, "node_modules"), "dir");
  const original = readFileSync(join(workspace, ranking), "utf8");
  const report = join(workspace, "result.json");

  function run() {
    rmSync(report, { force: true });
    const result = spawnSync(process.execPath, [
      resolve("node_modules/vitest/vitest.mjs"), "run", "tests/unit/recommendation-correctness.test.ts",
      "--reporter=json", `--outputFile=${report}`,
    ], { cwd: workspace, encoding: "utf8", timeout: 30_000 });
    if (result.error) throw result.error;
    if (![0, 1].includes(result.status)) throw new Error(`Unexpected Vitest exit: ${result.stderr}`);
    const parsed = JSON.parse(readFileSync(report, "utf8"));
    return { status: result.status, failures: parsed.testResults.flatMap(({ assertionResults }) =>
      assertionResults.filter(({ status }) => status === "failed").map(({ title }) => title),
    ) };
  }
  if (run().status !== 0) throw new Error("Unmodified recommendation suite failed");
  for (const mutation of mutations) {
    if (original.split(mutation.from).length !== 2) throw new Error(`Update mutation: ${mutation.name}`);
    writeFileSync(join(workspace, ranking), original.replace(mutation.from, mutation.to));
    const result = run();
    if (result.status !== 1 || !result.failures.some((title) => title.includes(mutation.test))) {
      throw new Error(`Expected regression survived: ${mutation.name}`);
    }
    console.log(`Detected regression: ${mutation.name}`);
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
