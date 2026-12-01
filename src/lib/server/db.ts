import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../../drizzle/schema";

function createDatabase(url: string) {
  const client = postgres(url, {
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
  });
  return drizzle(client, { schema });
}

let db: ReturnType<typeof createDatabase> | undefined;

export function getDatabase() {
  if (process.env.BENCH_SERVICE && process.env.BENCH_SERVICE !== "catalog") {
    throw new Error("Only Catalog can access the serving database");
  }
  if (db) return db;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing");
  const username = decodeURIComponent(new URL(url).username).split(".")[0];
  if (username !== "bench_catalog_reader") {
    throw new Error("DATABASE_URL must use a dedicated, least-privileged runtime role");
  }
  db = createDatabase(url);
  return db;
}
