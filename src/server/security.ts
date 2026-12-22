import { z } from "zod";
export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const privateHeaders = {
  "Cache-Control": "private, no-store",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
};
export function admin(
  id: string,
  list = process.env.ORIVELO_ADMIN_IDS ?? process.env.FORGE_ADMIN_IDS ?? "",
) {
  return (
    !!id &&
    list
      .split(",")
      .map((x) => x.trim())
      .includes(id)
  );
}
export function sameOrigin(req: Request, origin: string) {
  const expected = origin.replace(/\/+$/, "");
  if (
    req.method !== "GET" &&
    (!expected || req.headers.get("origin") !== expected)
  )
    throw new Problem(403, "Untrusted request origin.");
}
export async function bytes(req: Request | Response, max: number) {
  if (!req.body || Number(req.headers.get("content-length")) > max)
    throw new Problem(413, "Request too large or empty.");
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw new Problem(413, "Size limit exceeded.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
export async function body<T>(req: Request, schema: z.ZodType<T>, max = 65536) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    throw new Problem(415, "Expected JSON.");
  const data = await bytes(req, max);
  try {
    return schema.parse(JSON.parse(new TextDecoder().decode(data)));
  } catch {
    throw new Problem(400, "Check the submitted fields and size limits.");
  }
}
export function route(handler: (req: Request) => Promise<unknown>) {
  return async (req: Request) => {
    try {
      if (!process.env.APP_ORIGIN)
        throw new Problem(503, "Web authentication is not configured.");
      sameOrigin(req, process.env.APP_ORIGIN);
      const result = await handler(req);
      return result instanceof Response
        ? result
        : Response.json(result, { headers: privateHeaders });
    } catch (err) {
      const error =
        err instanceof Problem
          ? err
          : new Problem(503, "Service unavailable. Please try again.");
      return Response.json(
        { error: error.message },
        { status: error.status, headers: privateHeaders },
      );
    }
  };
}
