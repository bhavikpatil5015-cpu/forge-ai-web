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
              path: options?.path ?? "/",
              httpOnly: true,
              sameSite: "lax",
              secure: Boolean(process.env.APP_ORIGIN?.startsWith("https:")),
            });
          } catch {
            /* Server components are read-only. Proxy refreshes the page cookies. */
          }
        }
      },
    },
  });
}
const ALLOWED_PROVIDERS = new Set(["email", "google"]);

export function profileFromUser(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}) {
  const meta = user.user_metadata ?? {};
  const rawName = meta.display_name ?? meta.full_name ?? meta.name;
  const name =
    typeof rawName === "string" && rawName.trim() ? rawName.trim() : "Member";
  const email = typeof user.email === "string" ? user.email : "";
  const rawAvatar = meta.avatar_url ?? meta.picture;
  let avatarUrl: string | null = null;
  if (typeof rawAvatar === "string") {
    try {
      const parsed = new URL(rawAvatar);
      if (parsed.protocol === "https:") avatarUrl = parsed.toString();
    } catch {
      avatarUrl = null;
    }
  }
  return { name, email, avatarUrl };
}

export async function identity(req?: Request) {
  const client = await authClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (
    error &&
    ((typeof error.status === "number" && error.status >= 500) ||
      error.name === "AuthRetryableFetchError")
  )
    throw new Problem(
      503,
      "Authentication service temporarily unavailable. Please retry.",
    );
  const provider = user?.app_metadata?.provider;
  if (
    error ||
    !user ||
    !user.email_confirmed_at ||
    user.is_anonymous ||
    (provider && !ALLOWED_PROVIDERS.has(String(provider)))
  )
    throw new Problem(401, "Sign in with a verified email to continue.");
  if (req && req.headers.get("x-forge-user") !== user.id)
    throw new Problem(
      412,
      "The signed-in account changed. Reload to continue.",
    );
  return { client, user, id: user.id, profile: profileFromUser(user) };
}
