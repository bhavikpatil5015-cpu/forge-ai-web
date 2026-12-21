import { serverConfig } from "./supabase-config";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { Problem } from "./security";
export async function authClient() {
  const config = serverConfig();
  if (!config || !process.env.APP_ORIGIN)
    throw new Problem(503, "Supabase authentication is not configured.");
  const jar = await cookies();
  return createServerClient(config.url, config.key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll(items) {
        for (const { name, value, options } of items) {
          try {
            jar.set(name, value, {
              ...options,
              httpOnly: true,
              sameSite: "lax",
              secure: process.env.APP_ORIGIN!.startsWith("https:"),
            });
          } catch {
            /* Server components are read-only. Proxy refreshes the page cookies. */
          }
        }
      },
    },
  });
}
export async function identity(req?: Request) {
  const client = await authClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (
    error ||
    !user ||
    !user.email_confirmed_at ||
    user.is_anonymous ||
    (user.app_metadata?.provider && user.app_metadata.provider !== "email")
  )
    throw new Problem(401, "Sign in with a verified email to continue.");
  if (req && req.headers.get("x-forge-user") !== user.id)
    throw new Problem(
      412,
      "The signed-in account changed. Reload to continue.",
    );
  return { client, user, id: user.id };
}
