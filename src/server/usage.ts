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

const SEARCH_HOURLY_PER_USER = 20;
const SEARCH_DAILY_GLOBAL = 35;
const SEARCH_MONTHLY_GLOBAL = 900;

export async function checkSearchQuota(userId: string) {
  const db = database();
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  ).toISOString();

  const [userHour, globalDay, globalMonth] = await Promise.all([
    db
      .from("agent_execution_events")
      .select("task_id", { count: "exact", head: true })
      .eq("label", "tavily_search")
      .eq("user_id", userId)
      .gte("created_at", hourAgo),
    db
      .from("agent_execution_events")
      .select("task_id", { count: "exact", head: true })
      .eq("label", "tavily_search")
      .gte("created_at", dayAgo),
    db
      .from("agent_execution_events")
      .select("task_id", { count: "exact", head: true })
      .eq("label", "tavily_search")
      .gte("created_at", monthStart),
  ]);

  if (userHour.error || globalDay.error || globalMonth.error) {
    console.warn("[orivelo:research] quota_check_unavailable");
    return;
  }
  if ((userHour.count ?? 0) >= SEARCH_HOURLY_PER_USER) {
    throw new Problem(
      429,
      "Hourly web search limit reached. Please wait before searching again.",
    );
  }
  if ((globalDay.count ?? 0) >= SEARCH_DAILY_GLOBAL) {
    throw new Problem(
      429,
      "Daily free-tier web search quota reached. Please try again tomorrow.",
    );
  }
  if ((globalMonth.count ?? 0) >= SEARCH_MONTHLY_GLOBAL) {
    throw new Problem(
      429,
      "Monthly free-tier web search quota reached.",
    );
  }
}

export async function recordSearchUsage(userId: string, requestId: string) {
  const { error } = await database()
    .from("agent_execution_events")
    .upsert(
      {
        user_id: userId,
        task_id: requestId,
        step: 0,
        label: "tavily_search",
        result: "ok",
      },
      { onConflict: "user_id,task_id,step", ignoreDuplicates: true },
    );
  if (error) {
    console.warn("[orivelo:research] quota_record_failed");
  }
}
