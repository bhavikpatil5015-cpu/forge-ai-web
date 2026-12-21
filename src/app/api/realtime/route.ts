import { serverConfig } from "@/server/supabase-config";
import { identity } from "@/server/auth";
import { route, Problem } from "@/server/security";

// Only the current user's short-lived access token is needed by Realtime.
// Refresh credentials remain in HttpOnly cookies managed by Supabase SSR.
export const POST = route(async (request) => {
  const { client, id } = await identity(request);
  if (serverConfig()?.local)
    throw new Problem(503, "Local Realtime is disabled.");
  const { data, error } = await client.auth.getSession();
  let session = data.session;
  if (error || !session?.expires_at || session.user.id !== id)
    throw new Problem(401, "Sign in again.");
  if (session.expires_at * 1000 - Date.now() < 60000) {
    const refreshed = await client.auth.refreshSession();
    session = refreshed.data.session;
    if (refreshed.error || !session?.expires_at || session.user.id !== id)
      throw new Problem(401, "Sign in again.");
  }
  return { token: session.access_token, expiresAt: session.expires_at };
});
