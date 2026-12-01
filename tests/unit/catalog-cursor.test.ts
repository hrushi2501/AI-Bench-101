import { describe, expect, it } from "vitest";
import { CatalogCursorError, decodeCatalogCursor, encodeCatalogCursor } from "@/lib/server/catalog-cursor";

describe("catalog pagination cursor", () => {
  const secret = "test-only-signing-key-for-cursors";
  const scope = '["release", "1", "openai"]';
  const token = encodeCatalogCursor(scope, "gpt-5-4", secret);

  it("round trips an opaque keyset and binds it to scope and signature", () => {
    expect(decodeCatalogCursor(token, scope, secret)).toBe("gpt-5-4");
    expect(() => decodeCatalogCursor(token, scope.replace('"1"', '"2"'), secret)).toThrow(CatalogCursorError);
    expect(() => decodeCatalogCursor(token, scope.replace("openai", "google"), secret)).toThrow(CatalogCursorError);
    expect(() => decodeCatalogCursor(token, scope, secret + "rotated")).toThrow(CatalogCursorError);
    expect(() => decodeCatalogCursor(token + "x", scope, secret)).toThrow(CatalogCursorError);
    expect(() => decodeCatalogCursor("gpt-5-4", scope, secret)).toThrow(CatalogCursorError);
  });
});
