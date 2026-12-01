import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SQL_PATH = path.join(ROOT, "research", "05-upgradable-db-schema.sql");
const DRIZZLE_PATH = path.join(ROOT, "drizzle", "schema.ts");

const EXPECTED_TABLE_COUNT = 33;
const EXPECTED_VIEW_COUNT = 2;

function stripSqlComments(sql) {
  let out = "";
  let i = 0;
  let inSingleQuote = false;
  let inBlockComment = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        out += "  ";
        i += 2;
      } else {
        out += ch === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
      } else {
        if (ch === "'") {
          inSingleQuote = false;
        }
        i += 1;
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      out += "  ";
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
    }
    out += ch;
    i += 1;
  }

  return out;
}

function stripTsComments(source) {
  let out = "";
  let i = 0;
  let quote = null;
  let inBlockComment = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        out += "  ";
        i += 2;
      } else {
        out += ch === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    if (quote !== null) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      out += "  ";
      i += 2;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
    }
    out += ch;
    i += 1;
  }

  return out;
}

function findMatchingDelimiter(text, openIndex, openChar, closeChar, allowBackslashEscape) {
  let depth = 0;
  let quote = null;

  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (quote !== null) {
      if (allowBackslashEscape && ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (!allowBackslashEscape && quote === "'" && ch === "'" && next === "'") {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (allowBackslashEscape && (ch === "'" || ch === '"' || ch === "`")) {
      quote = ch;
      continue;
    }
    if (!allowBackslashEscape && ch === "'") {
      quote = "'";
      continue;
    }

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  throw new Error(`Unclosed delimiter '${openChar}' starting at offset ${openIndex}`);
}

function splitTopLevelCommas(body, allowBackslashEscape) {
  const parts = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let quote = null;
  let start = 0;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const next = body[i + 1];

    if (quote !== null) {
      if (allowBackslashEscape && ch === "\\" && i + 1 < body.length) {
        i += 1;
        continue;
      }
      if (!allowBackslashEscape && quote === "'" && ch === "'" && next === "'") {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (allowBackslashEscape && (ch === "'" || ch === '"' || ch === "`")) {
      quote = ch;
      continue;
    }
    if (!allowBackslashEscape && ch === "'") {
      quote = "'";
      continue;
    }

    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth -= 1;
    else if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth -= 1;
    else if (allowBackslashEscape && ch === "<") angleDepth += 1;
    else if (allowBackslashEscape && ch === ">" && (i === 0 || body[i - 1] !== "=")) {
      angleDepth = Math.max(0, angleDepth - 1);
    } else if (
      ch === "," &&
      parenDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0
    ) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }

  parts.push(body.slice(start));
  return parts;
}

function findTopLevelKeyword(text, startIndex, keywordRegex) {
  let depth = 0;
  let inSingleQuote = false;

  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inSingleQuote) {
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }

    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      continue;
    }

    if (depth === 0) {
      const prevChar = i === 0 ? " " : text[i - 1];
      if (!/[a-zA-Z0-9_]/.test(prevChar)) {
        const slice = text.slice(i);
        const match = keywordRegex.exec(slice);
        if (match && match.index === 0) {
          return { index: i, length: match[0].length };
        }
      }
    }
  }

  return null;
}

export function parseSqlSchema(rawSql) {
  const sql = stripSqlComments(rawSql);
  const tables = new Map();
  const views = new Map();

  const tableRegex = /CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([a-z_][a-z0-9_]*)\s*\(/gi;
  let match;
  while ((match = tableRegex.exec(sql)) !== null) {
    const tableName = match[1].toLowerCase();
    const openParenIdx = sql.indexOf("(", match.index);
    const closeParenIdx = findMatchingDelimiter(sql, openParenIdx, "(", ")", false);
    const body = sql.slice(openParenIdx + 1, closeParenIdx);
    const cols = new Set();

    for (const rawItem of splitTopLevelCommas(body, false)) {
      const item = rawItem.trim();
      if (!item) continue;
      if (/^(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE)\b/i.test(item)) {
        continue;
      }
      const colMatch = /^([a-z_][a-z0-9_]*)\s+/i.exec(item);
      if (!colMatch) {
        throw new Error(`Unable to parse column in SQL table '${tableName}': ${item}`);
      }
      cols.add(colMatch[1].toLowerCase());
    }

    tables.set(tableName, cols);
    tableRegex.lastIndex = closeParenIdx + 1;
  }

  const viewRegex = /CREATE\s+OR\s+REPLACE\s+VIEW\s+([a-z_][a-z0-9_]*)\b/gi;
  while ((match = viewRegex.exec(sql)) !== null) {
    const viewName = match[1].toLowerCase();
    const afterNameIdx = match.index + match[0].length;
    const asSelect = findTopLevelKeyword(sql, afterNameIdx, /^AS\s+SELECT\b/i);
    if (!asSelect) {
      throw new Error(`Unable to locate 'AS SELECT' for SQL view '${viewName}'`);
    }
    const selectStart = asSelect.index + asSelect.length;
    const fromKw = findTopLevelKeyword(sql, selectStart, /^FROM\b/i);
    if (!fromKw) {
      throw new Error(`Unable to locate 'FROM' for SQL view '${viewName}'`);
    }

    const selectList = sql.slice(selectStart, fromKw.index);
    const cols = new Set();

    for (const rawExpr of splitTopLevelCommas(selectList, false)) {
      const expr = rawExpr.trim();
      if (!expr) continue;
      const aliasMatch = /\bAS\s+([a-z_][a-z0-9_]*)\s*$/i.exec(expr);
      if (aliasMatch) {
        cols.add(aliasMatch[1].toLowerCase());
        continue;
      }
      const dotMatch = /\.([a-z_][a-z0-9_]*)\s*$/i.exec(expr);
      if (dotMatch) {
        cols.add(dotMatch[1].toLowerCase());
        continue;
      }
      throw new Error(`Unable to determine column name in SQL view '${viewName}': ${expr}`);
    }

    views.set(viewName, cols);
    viewRegex.lastIndex = fromKw.index + fromKw.length;
  }

  return { tables, views };
}

export function parseDrizzleSchema(rawTs) {
  const ts = stripTsComments(rawTs);
  const tables = new Map();
  const views = new Map();

  const relRegex = /pg(Table|View)\(\s*"([^"]+)"\s*,\s*(\{|([a-zA-Z_]\w*)\(\))/g;
  let match;
  while ((match = relRegex.exec(ts)) !== null) {
    const kind = match[1];
    const relName = match[2].toLowerCase();
    const factory = match[3] === "{" ? null : new RegExp(`const ${match[4]} = \\(\\) => \\(\\{`).exec(ts);
    if (match[4] && !factory) throw new Error(`Missing column factory for '${relName}'`);
    const openBraceIdx = factory ? factory.index + factory[0].length - 1 : ts.indexOf("{", match.index);
    const closeBraceIdx = findMatchingDelimiter(ts, openBraceIdx, "{", "}", true);
    const body = ts.slice(openBraceIdx + 1, closeBraceIdx);
    const cols = new Set();

    for (const rawProp of splitTopLevelCommas(body, true)) {
      const prop = rawProp.trim();
      if (!prop) continue;
      const colMatch = /^[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*[a-zA-Z_][a-zA-Z0-9_]*\(\s*"([^"]+)"/.exec(prop);
      if (!colMatch) {
        throw new Error(`Unable to parse Drizzle column in ${kind} '${relName}': ${prop}`);
      }
      cols.add(colMatch[1].toLowerCase());
    }

    if (kind === "Table") {
      tables.set(relName, cols);
    } else {
      views.set(relName, cols);
    }
    if (!factory) relRegex.lastIndex = closeBraceIdx + 1;
  }

  return { tables, views };
}

function diffRelationMaps(kind, sqlMap, drizzleMap) {
  const diffs = [];
  const allNames = new Set([...sqlMap.keys(), ...drizzleMap.keys()]);

  for (const name of [...allNames].sort()) {
    const sqlCols = sqlMap.get(name);
    const drizzleCols = drizzleMap.get(name);

    if (!sqlCols) {
      diffs.push(`${kind} '${name}': present in drizzle/schema.ts but missing from SQL schema`);
      continue;
    }
    if (!drizzleCols) {
      diffs.push(`${kind} '${name}': present in SQL schema but missing from drizzle/schema.ts`);
      continue;
    }

    const missingInDrizzle = [...sqlCols].filter((c) => !drizzleCols.has(c)).sort();
    const extraInDrizzle = [...drizzleCols].filter((c) => !sqlCols.has(c)).sort();

    if (missingInDrizzle.length > 0 || extraInDrizzle.length > 0) {
      const parts = [];
      if (missingInDrizzle.length > 0) {
        parts.push(`missing in Drizzle: [${missingInDrizzle.join(", ")}]`);
      }
      if (extraInDrizzle.length > 0) {
        parts.push(`extra in Drizzle: [${extraInDrizzle.join(", ")}]`);
      }
      diffs.push(`${kind} '${name}': ${parts.join("; ")}`);
    }
  }

  return diffs;
}

export function compareSchemas(sqlText, tsText) {
  const sqlSchema = parseSqlSchema(sqlText);
  const drizzleSchema = parseDrizzleSchema(tsText);
  const diffs = [
    ...diffRelationMaps("table", sqlSchema.tables, drizzleSchema.tables),
    ...diffRelationMaps("view", sqlSchema.views, drizzleSchema.views),
  ];

  if (sqlSchema.tables.size !== EXPECTED_TABLE_COUNT) {
    diffs.push(`Expected ${EXPECTED_TABLE_COUNT} SQL tables, found ${sqlSchema.tables.size}`);
  }
  if (sqlSchema.views.size !== EXPECTED_VIEW_COUNT) {
    diffs.push(`Expected ${EXPECTED_VIEW_COUNT} SQL views, found ${sqlSchema.views.size}`);
  }
  if (drizzleSchema.tables.size !== EXPECTED_TABLE_COUNT) {
    diffs.push(`Expected ${EXPECTED_TABLE_COUNT} Drizzle tables, found ${drizzleSchema.tables.size}`);
  }
  if (drizzleSchema.views.size !== EXPECTED_VIEW_COUNT) {
    diffs.push(`Expected ${EXPECTED_VIEW_COUNT} Drizzle views, found ${drizzleSchema.views.size}`);
  }

  return {
    ok: diffs.length === 0,
    sqlTableCount: sqlSchema.tables.size,
    sqlViewCount: sqlSchema.views.size,
    drizzleTableCount: drizzleSchema.tables.size,
    drizzleViewCount: drizzleSchema.views.size,
    diffs,
  };
}

function main() {
  const sqlText = fs.readFileSync(SQL_PATH, "utf8");
  const tsText = fs.readFileSync(DRIZZLE_PATH, "utf8");
  const result = compareSchemas(sqlText, tsText);

  if (!result.ok) {
    console.error("DRIZZLE SCHEMA DRIFT DETECTED:");
    for (const diff of result.diffs) {
      console.error(`  - ${diff}`);
    }
    process.exit(1);
  }

  console.log(
    `OK: ${result.sqlTableCount} tables and ${result.sqlViewCount} views in sync between ` +
      "research/05-upgradable-db-schema.sql and drizzle/schema.ts.",
  );
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main();
}
