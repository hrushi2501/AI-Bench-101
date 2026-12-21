import "server-only";
import { z } from "zod";

export const slug = z.string().max(100).regex(/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/);
export const protocolSlug = z.string().max(120).regex(/^[a-z0-9]+(?:[-_.:][a-z0-9]+)*$/);
export const pageLimit = z.string().regex(/^(?:[1-9]|[1-4][0-9]|50)$/).transform(Number);
export const modelCursor = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const maxJsonBytes = 16 * 1024;

async function readJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (contentType?.toLowerCase() !== "application/json" || !request.body) throw new Error("Expected JSON");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > maxJsonBytes) throw new Error("Body too large");
      body += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function validate<Schema extends z.ZodType>(schema: Schema, input: unknown) {
  const badRequest = Response.json({ error: "Invalid request" }, {
    status: 400,
    headers: { "Cache-Control": "no-store" },
  });
  let data = input;
  try {
    if (input instanceof Request) data = await readJson(input);
    if (input instanceof URLSearchParams) {
      if (input.size > 16) return { ok: false, response: badRequest } as const;
      const entries = new Map(input);
      if (entries.size !== input.size) return { ok: false, response: badRequest } as const;
      data = Object.fromEntries(entries);
    }
  } catch {
    return { ok: false, response: badRequest } as const;
  }
  const result = schema.safeParse(data);
  return result.success
    ? { ok: true, data: result.data } as const
    : { ok: false, response: badRequest } as const;
}
