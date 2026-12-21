import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" });
const url = process.env.DATABASE_INTROSPECTION_URL;
if (!url) throw new Error("Set DATABASE_INTROSPECTION_URL before running db:pull");

export default defineConfig({
  dialect: "postgresql",
  out: "./drizzle/introspected",
  dbCredentials: { url },
  schemaFilter: ["public"],
});
