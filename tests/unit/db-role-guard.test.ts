import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const postgresMock = vi.fn<(url: string, opts: Record<string, unknown>) => { url: string; opts: Record<string, unknown> }>(
  (url, opts) => ({ url, opts }),
);
const drizzleMock = vi.fn<(client: unknown, config: Record<string, unknown>) => { client: unknown; config: Record<string, unknown> }>(
  (client, config) => ({ client, config }),
);

vi.mock("postgres", () => ({
  default: postgresMock,
}));

vi.mock("drizzle-orm/postgres-js", () => ({
  drizzle: drizzleMock,
}));

describe("getDatabase role guard", () => {
  let savedDatabaseUrl: string | undefined;

  beforeEach(() => {
    savedDatabaseUrl = process.env.DATABASE_URL;
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (savedDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = savedDatabaseUrl;
    }
  });

  it("throws when DATABASE_URL is missing or empty", async () => {
    delete process.env.DATABASE_URL;
    const { getDatabase } = await import("@/lib/server/db");
    expect(() => getDatabase()).toThrow("DATABASE_URL is missing");

    vi.resetModules();
    process.env.DATABASE_URL = "";
    const reloaded = await import("@/lib/server/db");
    expect(() => reloaded.getDatabase()).toThrow("DATABASE_URL is missing");
    expect(postgresMock).not.toHaveBeenCalled();
  });

  it("throws TypeError when DATABASE_URL is an invalid URL", async () => {
    process.env.DATABASE_URL = "not-a-valid-url";
    const { getDatabase } = await import("@/lib/server/db");
    expect(() => getDatabase()).toThrow(TypeError);
    expect(postgresMock).not.toHaveBeenCalled();
  });

  it.each([
    ["postgres", "postgresql://postgres:secret@localhost:5432/postgres"],
    [
      "postgres.<ref>",
      "postgresql://postgres.exampleprojectref:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
    ],
    ["service_role", "postgresql://service_role:secret@localhost:5432/postgres"],
    ["supabase_admin", "postgresql://supabase_admin:secret@localhost:5432/postgres"],
    ["anon", "postgresql://anon:secret@localhost:5432/postgres"],
    ["empty username", "postgresql://localhost:5432/postgres"],
  ])("rejects privileged or non-catalog role (%s)", async (_label, url) => {
    process.env.DATABASE_URL = url;
    const { getDatabase } = await import("@/lib/server/db");
    expect(() => getDatabase()).toThrow(
      "DATABASE_URL must use a dedicated, least-privileged runtime role",
    );
    expect(postgresMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "bench_catalog_reader",
      "postgresql://bench_catalog_reader:secret@localhost:6543/postgres",
    ],
    [
      "bench_catalog_reader.<ref>",
      "postgresql://bench_catalog_reader.exampleprojectref:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require",
    ],
  ])("accepts %s and caches the database singleton", async (_label, url) => {
    process.env.DATABASE_URL = url;
    const { getDatabase } = await import("@/lib/server/db");
    const first = getDatabase();
    const second = getDatabase();

    expect(first).toBe(second);
    expect(postgresMock).toHaveBeenCalledTimes(1);
    expect(postgresMock).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ prepare: false }),
    );
    expect(drizzleMock).toHaveBeenCalledTimes(1);
  });
});
