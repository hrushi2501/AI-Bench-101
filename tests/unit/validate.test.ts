import { describe, expect, it } from "vitest";
import { z } from "zod";
import { modelCursor, pageLimit, slug, validate } from "@/lib/server/validate";

async function expectBadRequest(result: Awaited<ReturnType<typeof validate>>) {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error("Expected validation failure");
  }
  expect(result.response.status).toBe(400);
  expect(result.response.headers.get("Cache-Control")).toBe("no-store");
  await expect(result.response.json()).resolves.toEqual({ error: "Invalid request" });
}

describe("validate schemas and request/query validation", () => {
  it("validates slug format and rejects malformed or injection inputs", () => {
    expect(slug.safeParse("gpt-5-4").success).toBe(true);
    expect(slug.safeParse("gpt-5.4").success).toBe(true);
    expect(slug.safeParse("general_chat").success).toBe(true);
    expect(slug.safeParse("a".repeat(100)).success).toBe(true);

    for (const bad of [
      "",
      "GPT-5",
      "-bad",
      "bad-",
      "a..b",
      "a".repeat(101),
      "' OR 1=1--",
      "<script>alert(1)</script>",
    ]) {
      expect(slug.safeParse(bad).success).toBe(false);
    }
  });

  it("validates pageLimit bounds 1..50 and rejects invalid strings", () => {
    expect(pageLimit.parse("1")).toBe(1);
    expect(pageLimit.parse("20")).toBe(20);
    expect(pageLimit.parse("50")).toBe(50);

    for (const bad of ["0", "01", "51", "-1", "1.5", "10a", ""]) {
      expect(pageLimit.safeParse(bad).success).toBe(false);
    }
  });

  it("validates modelCursor format and rejects dots, underscores, uppercase, and injections", () => {
    expect(modelCursor.safeParse("claude-opus-4-5").success).toBe(true);
    expect(modelCursor.safeParse("a".repeat(100)).success).toBe(true);

    for (const bad of [
      "",
      "gpt-5.4",
      "general_chat",
      "Claude-Opus",
      "-bad",
      "bad-",
      "a".repeat(101),
      "' OR 1=1--",
      "<script>alert(1)</script>",
    ]) {
      expect(modelCursor.safeParse(bad).success).toBe(false);
    }
  });

  it("rejects unknown keys on z.strictObject with 400 + Cache-Control: no-store", async () => {
    const schema = z.strictObject({
      limit: pageLimit.optional(),
      cursor: modelCursor.optional(),
    });
    const res = await validate(schema, { limit: "10", extra: "x" });
    await expectBadRequest(res);
  });

  it("validates URLSearchParams, enforcing <= 16 params, unique keys, and safe values", async () => {
    const querySchema = z.strictObject({
      limit: pageLimit.optional(),
      cursor: modelCursor.optional(),
    });

    const valid = await validate(
      querySchema,
      new URLSearchParams("limit=20&cursor=claude-opus-4-5"),
    );
    expect(valid).toEqual({
      ok: true,
      data: { limit: 20, cursor: "claude-opus-4-5" },
    });

    const sixteenKeys = z.strictObject(
      Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`k${i}`, slug])),
    );
    const sixteenParams = new URLSearchParams(
      Array.from({ length: 16 }, (_, i) => [`k${i}`, "ok"]),
    );
    const validSixteen = await validate(sixteenKeys, sixteenParams);
    expect(validSixteen.ok).toBe(true);

    const seventeenParams = new URLSearchParams(
      Array.from({ length: 17 }, (_, i) => [`k${i}`, "ok"]),
    );
    await expectBadRequest(await validate(z.strictObject({}).passthrough(), seventeenParams));

    await expectBadRequest(
      await validate(querySchema, new URLSearchParams("limit=10&limit=20")),
    );

    await expectBadRequest(
      await validate(querySchema, new URLSearchParams({ cursor: "' OR 1=1--" })),
    );
    await expectBadRequest(
      await validate(querySchema, new URLSearchParams({ cursor: "<script>alert(1)</script>" })),
    );
  });

  it("validates JSON Request bodies including content-type, empty/invalid JSON, UTF-8, and 16 KiB limit", async () => {
    const bodySchema = z.strictObject({ slug });

    const validReq = new Request("https://example.test/api", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ slug: "gpt-5.4" }),
    });
    expect(await validate(bodySchema, validReq)).toEqual({
      ok: true,
      data: { slug: "gpt-5.4" },
    });

    const payloadSchema = z.strictObject({ payload: z.string() });
    const exact16KiB = JSON.stringify({ payload: "a".repeat(16 * 1024 - 14) });
    expect(Buffer.byteLength(exact16KiB, "utf8")).toBe(16_384);
    const exactReq = new Request("https://example.test/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: exact16KiB,
    });
    const exactRes = await validate(payloadSchema, exactReq);
    expect(exactRes.ok).toBe(true);

    const over16KiB = JSON.stringify({ payload: "a".repeat(16 * 1024 - 13) });
    expect(Buffer.byteLength(over16KiB, "utf8")).toBe(16_385);
    const overReq = new Request("https://example.test/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: over16KiB,
    });
    await expectBadRequest(await validate(payloadSchema, overReq));

    await expectBadRequest(
      await validate(
        bodySchema,
        new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: JSON.stringify({ slug: "gpt-5.4" }),
        }),
      ),
    );

    await expectBadRequest(
      await validate(
        bodySchema,
        new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    await expectBadRequest(
      await validate(
        bodySchema,
        new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "",
        }),
      ),
    );

    await expectBadRequest(
      await validate(
        bodySchema,
        new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{bad",
        }),
      ),
    );

    await expectBadRequest(
      await validate(
        bodySchema,
        new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: new Uint8Array([0xff, 0xfe]),
        }),
      ),
    );

    await expectBadRequest(
      await validate(
        bodySchema,
        new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: "<script>alert(1)</script>" }),
        }),
      ),
    );
  });
});
