import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "next-env.d.ts", "drizzle/introspected/**", ".venv/**", "node_modules/**", "__pycache__/**", "ingest/**", "pilot/**", "research/**", ".github/**"]),
  {
    files: ["src/app/**/*.{ts,tsx}", "src/lib/server/**/*.ts"],
    ignores: ["src/lib/server/db.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [
          { name: "postgres", message: "Use the server-only Drizzle connection." },
          { name: "drizzle-orm", importNames: ["sql"], message: "Use Drizzle query builders for application reads." },
        ],
        patterns: ["drizzle-orm/postgres-js"],
      }],
      "no-restricted-syntax": ["error",
        {
          selector: "CallExpression[callee.property.name='select'][arguments.length=0]",
          message: "List the columns this read returns.",
        },
        {
          selector: "CallExpression[callee.property.name='offset']",
          message: "Use keyset pagination on an indexed ordering column.",
        },
      ],
    },
  },
]);
