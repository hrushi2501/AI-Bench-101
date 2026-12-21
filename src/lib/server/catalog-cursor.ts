import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export class CatalogCursorError extends Error {}

export function catalogCursorRejected() {
  return Response.json({ error: "Catalog page expired or invalid. Start from the first page." }, {
    status: 409,
    headers: { "Cache-Control": "no-store" },
  });
}

function scopeHash(scope: string) {
  return createHash("sha256").update(scope).digest("base64url");
}

function signature(body: string, secret: string) {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function encodeCatalogCursor(scope: string, slug: string, secret: string) {
  const body = Buffer.from(JSON.stringify([scopeHash(scope), slug])).toString("base64url");
  return `v1.${body}.${signature(body, secret)}`;
}

export function decodeCatalogCursor(cursor: string, scope: string, secret: string): string {
  const [version, body, actual, extra] = cursor.split(".");
  if (version !== "v1" || !body || !actual || extra !== undefined) throw new CatalogCursorError();
  const expected = Buffer.from(signature(body, secret));
  const supplied = Buffer.from(actual);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    throw new CatalogCursorError();
  }
  const [savedScope, slug] = JSON.parse(Buffer.from(body, "base64url").toString());
  if (savedScope !== scopeHash(scope) || typeof slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new CatalogCursorError();
  }
  return slug;
}
