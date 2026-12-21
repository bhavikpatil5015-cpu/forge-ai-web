import { serverConfig } from "./supabase-config";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";
import { Problem } from "./security";
export function database() {
  const config = serverConfig();
  if (!config || !process.env.SUPABASE_SECRET_KEY || config.local)
    throw new Problem(503, "Privileged backend configuration is unavailable.");
  return createClient(config.url, process.env.SUPABASE_SECRET_KEY!, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
export function checked<T>({ error, data }: { error: unknown; data: T }) {
  if (error)
    throw new Problem(
      503,
      "Database operation failed. Check the web migration and retry.",
    );
  return data;
}
export const tables = [
  "agent_tasks",
  "agent_execution_events",
  "dev_team_projects",
  "research_projects",
  "automation_workflows",
  "attachments",
  "usage_records",
] as const;
export async function rows(
  db: SupabaseClient,
  id: string,
  table: (typeof tables)[number],
  page: number,
) {
  return (
    checked(
      await db
        .from(table)
        .select("*")
        .eq("user_id", id)
        .order("created_at", { ascending: false })
        .order(
          table === "usage_records" || table === "agent_execution_events"
            ? "task_id"
            : "id",
        )
        .range(page * 49, page * 49 + 48),
    ) ?? []
  );
}
