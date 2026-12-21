import { serverConfig } from "./supabase-config";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Problem } from "./security";

type Operation =
  | { action: "delete-account"; confirm: "DELETE" }
  | { action: "delete-file"; id: string }
  | { action: "upload"; name: string; data: Uint8Array };

// Forward only the verified user's session. The elevated client lives in
// the web project's Edge Function and never crosses the network boundary.
export async function privileged(
  client: SupabaseClient,
  user: string,
  operation: Operation,
) {
  const config = serverConfig();
  if (!config || config.local)
    throw new Problem(503, "The private function is not available here.");
  const { data, error } = await client.auth.getSession();
  if (error || !data.session || data.session.user.id !== user)
    throw new Problem(401, "Please sign in again.");
  const upload = operation.action === "upload";
  const headers = new Headers({
    Authorization: "Bearer " + data.session.access_token,
    apikey: config.key,
    "Content-Type": upload ? "application/octet-stream" : "application/json",
  });
  if (upload) headers.set("x-filename", encodeURIComponent(operation.name));
  const response = await fetch(config.url + "/functions/v1/forge-private", {
    method: "POST",
    headers,
    body: upload
      ? new Blob([new Uint8Array(operation.data)])
      : JSON.stringify(operation),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) {
    if (response.status === 403)
      throw new Problem(
        403,
        "Sign out and sign in again before account deletion.",
      );
    if (response.status === 429)
      throw new Problem(429, "Upload limit reached. Try again later.");
    throw new Problem(
      503,
      "Private operation unavailable. Check the web project's function deployment.",
    );
  }
  return response.json();
}
