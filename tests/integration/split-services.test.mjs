import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

const loopback = "127.0.0.1";
const task = "function_tool_calling";
const models = ["split-alpha", "split-beta"];

async function listen(server, port = 0) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, loopback, resolve);
  });
  return server.address().port;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

function request(url, path, payload, token) {
  return fetch(url + path, {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(7000),
  });
}

async function expectStatus(response, expected) {
  if (response.status !== expected) {
    assert.fail(`Expected ${expected} from ${response.url}; received ${response.status}: ${await response.text()}`);
  }
}

async function startProfile(t, name, vars) {
  const reservation = createHttpServer();
  const port = await listen(reservation);
  await close(reservation);
  const url = `http://${loopback}:${port}`;

  // Pass only runtime settings required by this role. Blank values also mask local .env files.
  const environment = {
    PATH: process.env.PATH,
    NEXT_TELEMETRY_DISABLED: "1",
    BENCH_SERVICE: name,
    DATABASE_URL: "",
    DATABASE_INTROSPECTION_URL: "",
    CATALOG_PUBLICATION_ID: "",
    UPSTASH_REDIS_REST_URL: "",
    UPSTASH_REDIS_REST_TOKEN: "",
    BENCH_WEB_CATALOG_TOKEN: "",
    BENCH_WEB_RECOMMENDATIONS_TOKEN: "",
    BENCH_RECOMMENDATIONS_CATALOG_TOKEN: "",
    BENCH_CATALOG_URL: "",
    BENCH_RECOMMENDATIONS_URL: "",
    JUDGE_CHAT_URL: "",
    JUDGE_API_KEY: "",
    JUDGE_MODEL: "",
    ...vars,
  };

  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", loopback, "-p", String(port)], {
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (chunk) => { output = (output + chunk).slice(-4000); });
  }
  const exited = new Promise((resolve) => server.once("exit", resolve));
  t.after(async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    server.kill("SIGCONT");
    server.kill("SIGTERM");
    const timeout = delay(2000, false, { ref: false });
    if (await Promise.race([exited.then(() => true), timeout]) === false) {
      server.kill("SIGKILL");
      await exited;
    }
  });

  for (let attempt = 0; attempt < 80 && server.exitCode === null; attempt++) {
    const health = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(300) }).catch(() => null);
    if (health?.ok) {
      assert.deepEqual(await health.json(), { status: "ok", service: `bench101-${name}` });
      return { server, url };
    }
    await delay(150);
  }
  assert.fail(`Could not start ${name}: ${output}`);
}

test("SVC-01: split serving isolates credentials, preserves evidence and recovers from degraded dependencies", { timeout: 65000 }, async (t) => {
  const database = process.env.BENCH_TEST_DATABASE_URL;
  assert.ok(database, "Set BENCH_TEST_DATABASE_URL to the disposable smoke database reader DSN");
  const databaseUrl = new URL(database);
  assert.equal(databaseUrl.hostname, loopback, "Integration suite requires a loopback disposable database");
  assert.equal(databaseUrl.username, "bench_catalog_reader");

  const temp = await mkdtemp(join(tmpdir(), "bench-split-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const certificatePath = join(temp, "judge.crt");
  const keyPath = join(temp, "judge.key");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", `/CN=${loopback}`, "-addext", `subjectAltName=IP:${loopback}`,
    "-keyout", keyPath, "-out", certificatePath,
  ], { stdio: "pipe" });
  let judgeMode = "ready";
  const judgeCalls = [];
  const judgeServer = createHttpsServer({
    cert: await readFile(certificatePath), key: await readFile(keyPath),
  }, async (incoming, response) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    judgeCalls.push(JSON.parse(Buffer.concat(chunks).toString()));
    if (judgeMode === "timeout") return;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ message: { content: judgeMode === "ready"
        ? JSON.stringify({ task, hasUnverifiedRequirements: false })
        : "invalid judge response" } }],
    }));
  });
  const judgePort = await listen(judgeServer);
  t.after(() => close(judgeServer));

  let redisHealthy = true;
  let redisFailures = 0;
  const redisValues = new Map();
  const redisServer = createHttpServer(async (incoming, response) => {
    if (!redisHealthy) {
      redisFailures++;
      response.writeHead(503, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "Fixture unavailable" }));
      return;
    }
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    const execute = ([command, key, value]) => {
      switch (command.toLowerCase()) {
        case "get": return { result: redisValues.get(key) ?? null };
        case "set": redisValues.set(key, value); return { result: "OK" };
        default: return { result: 1 };
      }
    };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(Array.isArray(payload[0]) ? payload.map(execute) : execute(payload)));
  });
  const redisPort = await listen(redisServer);
  t.after(() => close(redisServer));

  const snapshot = process.env.BENCH_TEST_SNAPSHOT === "1";
  const webCatalog = randomUUID();
  const webRecommendations = randomUUID();
  const recommendationsCatalog = randomUUID();
  const catalog = await startProfile(t, "catalog", {
    DATABASE_URL: database,
    CATALOG_PUBLICATION_ID: snapshot ? "" : "split-fixture",
    CATALOG_SNAPSHOT_LIST: snapshot ? "1" : "",
    CATALOG_CURSOR_SECRET: randomUUID(),
    UPSTASH_REDIS_REST_URL: snapshot ? `http://${loopback}:${redisPort}` : "",
    UPSTASH_REDIS_REST_TOKEN: snapshot ? randomUUID() : "",
    BENCH_WEB_CATALOG_TOKEN: webCatalog,
    BENCH_RECOMMENDATIONS_CATALOG_TOKEN: recommendationsCatalog,
  });
  const recommendations = await startProfile(t, "recommendations", {
    BENCH_CATALOG_URL: catalog.url,
    BENCH_WEB_RECOMMENDATIONS_TOKEN: webRecommendations,
    BENCH_RECOMMENDATIONS_CATALOG_TOKEN: recommendationsCatalog,
    JUDGE_CHAT_URL: `https://${loopback}:${judgePort}/chat`,
    JUDGE_API_KEY: randomUUID(),
    JUDGE_MODEL: "split-fixture-judge",
    NODE_EXTRA_CA_CERTS: certificatePath,
  });
  const web = await startProfile(t, "web", {
    CATALOG_SNAPSHOT_LIST: snapshot ? "1" : "",
    BENCH_CATALOG_URL: catalog.url,
    BENCH_RECOMMENDATIONS_URL: recommendations.url,
    BENCH_WEB_CATALOG_TOKEN: webCatalog,
    BENCH_WEB_RECOMMENDATIONS_TOKEN: webRecommendations,
    UPSTASH_REDIS_REST_URL: `http://${loopback}:${redisPort}`,
    UPSTASH_REDIS_REST_TOKEN: randomUUID(),
  });

  const catalogPath = "/api/internal/v1/catalog";
  const recommendationPath = "/api/recommendations";
  const inputs = { prompt: "Choose a model for calling tools with functions.", models };
  await expectStatus(await request(catalog.url, catalogPath, { operation: "evidence", models }, webCatalog), 403);
  await expectStatus(await request(catalog.url, catalogPath, { operation: "list", query: {} }, recommendationsCatalog), 403);
  await expectStatus(await request(catalog.url, catalogPath, { operation: "evidence", models }), 404);
  await expectStatus(await request(web.url, catalogPath, { operation: "summary" }, webCatalog), 404);
  await expectStatus(await request(recommendations.url, "/api/internal/v1/recommendations", inputs, webCatalog), 404);
  await expectStatus(await request(recommendations.url, recommendationPath, inputs), 404);

  const list = await request(web.url, "/api/catalog/models?q=split");
  await expectStatus(list, 200);
  assert.deepEqual((await list.json()).models.map(({ slug }) => slug), models);
  const packetResponse = await request(catalog.url, catalogPath, { operation: "evidence", models }, recommendationsCatalog);
  await expectStatus(packetResponse, 200);
  const packet = await packetResponse.json();
  if (snapshot) {
    assert.match(packet.publicationId, /^[a-f0-9-]{36}:1$/);
    const summary = await request(catalog.url, catalogPath, { operation: "summary" }, webCatalog);
    await expectStatus(summary, 200);
    assert.ok((await summary.json()).benchmarks.some(({ slug }) => slug === "bfcl"));
    const detail = await request(catalog.url, catalogPath, { operation: "detail", slug: models[0] }, webCatalog);
    await expectStatus(detail, 200);
    const profile = await detail.json();
    assert.deepEqual(profile.scores.map(({ metricValue }) => metricValue), [90]);
    assert.equal(profile.taskFitSummaries[0]?.evidence[0]?.resultId,
      packet.rows.find(({ version }) => version === 'split-alpha-v1')?.id);
    const first = await request(web.url, "/api/catalog/models?q=split&limit=1");
    await expectStatus(first, 200);
    const { nextCursor } = await first.json();
    assert.match(nextCursor, /^v1\./);
    const second = await request(web.url, `/api/catalog/models?q=split&limit=1&cursor=${nextCursor}`);
    await expectStatus(second, 200);
    assert.deepEqual((await second.json()).models.map(({ slug }) => slug), [models[1]]);
  } else {
    assert.equal(packet.publicationId, "split-fixture");
  }
  assert.equal(packet.rows.length, 2);
  assert.ok(packet.rows.every(({ source }) => source === "https://evidence.example/split-public"));

  async function assertRecommendation(body) {
    const response = await request(web.url, recommendationPath, body);
    await expectStatus(response, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const result = await response.json();
    assert.equal(result.status, "results");
    assert.equal(result.method, "benchmark");
    assert.equal(result.publicationId, packet.publicationId);
    assert.deepEqual(result.picks.map(({ slug }) => slug), models);
    assert.deepEqual(result.picks.map(({ evidence }) => evidence.value), ["90.0000", "80.0000"]);
    assert.ok(result.picks.every(({ evidence }) => packet.rows.some(({ id }) => id === evidence.id)));
  }

  await assertRecommendation(inputs);
  assert.equal(judgeCalls.length, 1);
  assert.equal(JSON.parse(judgeCalls[0].messages[1].content).evidence.length, 2);

  redisHealthy = false;
  judgeMode = "malformed";
  await assertRecommendation({ ...inputs, task });
  assert.ok(redisFailures > 0, "Redis failure should be observed by the Web service");
  assert.equal(judgeCalls.length, 2);

  redisHealthy = true;
  judgeMode = "timeout";
  await assertRecommendation({ ...inputs, task });
  assert.equal(judgeCalls.length, 3);

  judgeMode = "ready";
  assert.ok(catalog.server.kill("SIGSTOP"));
  try {
    const unavailable = await request(web.url, recommendationPath, inputs);
    await expectStatus(unavailable, 503);
    assert.equal(unavailable.headers.get("cache-control"), "no-store");
    assert.equal(judgeCalls.length, 3, "Catalog timeout should suppress the judge request");
  } finally {
    catalog.server.kill("SIGCONT");
  }
  await assertRecommendation(inputs);
  assert.equal(judgeCalls.length, 4);
  if (snapshot) {
    const admin = process.env.BENCH_TEST_PUBLICATION_ADMIN_URL;
    assert.ok(admin, "Set BENCH_TEST_PUBLICATION_ADMIN_URL for the disposable cutover test");
    const adminUrl = new URL(admin);
    assert.equal(adminUrl.hostname, loopback);
    assert.equal(adminUrl.pathname, databaseUrl.pathname);
    assert.equal(adminUrl.port, databaseUrl.port);
    const sql = (statement) => execFileSync("psql", [
      "--dbname", admin, "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", statement,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

    const firstPage = await request(web.url, "/api/catalog/models");
    await expectStatus(firstPage, 200);
    const warmPage = await request(web.url, "/api/catalog/models");
    await expectStatus(warmPage, 200);
    assert.equal(warmPage.headers.get("x-bench-catalog-cache"), "HIT");
    assert.equal(warmPage.headers.get("cache-control"), "no-store");
    const pageBefore = await request(web.url, "/api/catalog/models?q=split&limit=1");
    const { nextCursor } = await pageBefore.json();
    const oldRelease = packet.publicationId.split(":")[0];
    assert.match(oldRelease, /^[a-f0-9-]{36}$/);

    assert.equal(sql(`
      SELECT bench_publication.withdraw_source(
        (SELECT id FROM public.source_snapshots WHERE source_slug = 'split-qa-public'), 1
      )
    `), "2");
    const coldPage = await request(web.url, "/api/catalog/models");
    await expectStatus(coldPage, 200);
    assert.equal(coldPage.headers.get("x-bench-catalog-cache"), "MISS");
    await expectStatus(await request(web.url, `/api/catalog/models?q=split&limit=1&cursor=${nextCursor}`), 409);
    async function assertWithdrawn() {
      const evidence = await request(catalog.url, catalogPath, { operation: "evidence", models }, recommendationsCatalog);
      await expectStatus(evidence, 200);
      assert.deepEqual((await evidence.json()).rows, []);
      const detail = await request(catalog.url, catalogPath, { operation: "detail", slug: models[0] }, webCatalog);
      await expectStatus(detail, 200);
      const profile = await detail.json();
      assert.deepEqual(profile.scores, []);
      assert.deepEqual(profile.taskFitSummaries, []);
    }
    await assertWithdrawn();
    assert.throws(() => sql(`
      BEGIN ISOLATION LEVEL REPEATABLE READ;
      SELECT bench_publication.restore('${oldRelease}', 2);
      COMMIT;
    `), /Release is no longer eligible/);

    const capture = (key, generation) => sql(`
      BEGIN ISOLATION LEVEL REPEATABLE READ;
      SELECT bench_publication.capture('${key}', ${generation}, ARRAY[]::uuid[],
        ARRAY[(SELECT id FROM public.ingestion_batches WHERE idempotency_key = 'split-qa')]);
      COMMIT;
    `);
    const safeRelease = capture("split-safe-rollback", 2);
    assert.match(safeRelease, /^[a-f0-9-]{36}$/);
    capture("split-safe-candidate", 3);
    assert.equal(sql(`
      BEGIN ISOLATION LEVEL REPEATABLE READ;
      SELECT bench_publication.restore('${safeRelease}', 4);
      COMMIT;
    `), "5");
    await assertWithdrawn();
  }

});
