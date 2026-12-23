import { route, body } from "@/server/security";
import { identity } from "@/server/auth";
import { technicalInput, limit, investigate, mcp } from "@/server/technical";
export const POST = route(async (req) => {
  const { id } = await identity(req);
  limit(id);
  const input = await body(req, technicalInput, 8192);
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(10000)]);
  return input.op === "research"
    ? investigate(input.query, signal)
    : mcp(id, input, signal);
});
