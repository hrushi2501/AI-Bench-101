import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/db", () => ({ getDatabase: vi.fn() }));
vi.mock("@/lib/server/rate-limit", () => ({ rateLimit: vi.fn() }));

import { POST } from "@/app/api/recommendations/route";

function request(body: string) {
  return new Request("http://localhost/api/recommendations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

describe("recommendation request validation", () => {
  it("rejects duplicate candidates", async () => {
    const response = await POST(request(JSON.stringify({ prompt: "Select a model", models: ["model-a", "model-a"] })));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects oversized bodies", async () => {
    const response = await POST(request(" ".repeat(24_001)));
    expect(response.status).toBe(413);
  });
});
