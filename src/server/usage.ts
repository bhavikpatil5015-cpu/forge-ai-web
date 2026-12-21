import { database, checked } from "./database";
import { Problem } from "./security";
export async function reserve(id: string, request: string, kind: string) {
  const status = checked(
    await database().rpc("forge_reserve", {
      u: id,
      request_id: request,
      operation: kind,
    }),
  );
  if (status === "duplicate")
    throw new Problem(409, "This request already ran.");
  if (status !== "ok")
    throw new Problem(
      429,
      status === "busy"
        ? "Too many active requests."
        : "Usage limit reached. Try again later.",
    );
}
export async function finish(id: string, request: string, status: string) {
  checked(
    await database()
      .from("agent_tasks")
      .update({ status, finished_at: new Date().toISOString() })
      .eq("user_id", id)
      .eq("id", request),
  );
}
