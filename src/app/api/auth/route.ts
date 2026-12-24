import { z } from "zod";
import { authClient, identity } from "@/server/auth";
import { body, normalizeOrigin, route, Problem } from "@/server/security";
import { privileged } from "@/server/privileged";

const email = z.email().max(254);
const password = z.string().min(8).max(256);
const schema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("register"),
    name: z.string().trim().min(1).max(100),
    email,
    password,
  }),
  z.strictObject({ action: z.literal("login"), email, password }),
  z.strictObject({ action: z.literal("forgot"), email }),
  z.strictObject({ action: z.literal("reset"), password }),
  z.strictObject({ action: z.enum(["google", "logout", "delete"]) }),
]);
export const POST = route(async (req) => {
  const form = await body(req, schema, 4096);
  const { auth } = await authClient();
  const origin = normalizeOrigin(process.env.APP_ORIGIN);
  if (!origin)
    throw new Problem(503, "Web authentication is not configured.");
  const callback = origin + "/auth/callback";
  const failed = new Problem(
    400,
    "Authentication failed. Check your credentials or request a fresh link.",
  );
  if (form.action === "google") {
    const { data, error } = await auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: callback,
      },
    });
    if (error || !data?.url)
      throw new Problem(
        503,
        "Google sign-in is unavailable. Verify the Google provider is enabled in Supabase.",
      );
    let target: URL;
    try {
      target = new URL(data.url);
    } catch {
      throw failed;
    }
    const isAllowed =
      target.protocol === "https:" ||
      (target.protocol === "http:" &&
        (target.hostname === "127.0.0.1" || target.hostname === "localhost"));
    if (!isAllowed) throw failed;
    return { url: target.toString() };
  }
  if (form.action === "register") {
    const { data, error } = await auth.signUp({
      email: form.email,
      password: form.password,
      options: {
        emailRedirectTo: callback,
        data: { full_name: form.name, display_name: form.name },
      },
    });
    if (error)
      throw new Problem(
        error.status === 429 ? 429 : 400,
        "Registration or confirmation email request failed. Please try again later.",
      );
    if (data.session && data.user?.email_confirmed_at)
      return { url: "/workspace" };
    return {
      message:
        "Open the confirmation link in this browser if it arrives. Email verification is required.",
    };
  }
  if (form.action === "login") {
    const { data, error } = await auth.signInWithPassword({
      email: form.email,
      password: form.password,
    });
    if (error?.code === "email_not_confirmed")
      throw new Problem(403, "Verify your email before signing in.");
    if (error || !data.user?.email_confirmed_at) throw failed;
    return { url: "/workspace" };
  }
  if (form.action === "forgot") {
    const { error } = await auth.resetPasswordForEmail(form.email, {
      redirectTo: callback + "?recovery=1",
    });
    if (error)
      throw new Problem(
        error.status === 429 ? 429 : 400,
        "Recovery request failed. Please try again later.",
      );
    return {
      message:
        "If a recovery email arrives, open it in this browser to reset your password.",
    };
  }
  if (form.action === "reset") {
    const { data, error } = await auth.getUser();
    if (error || !data.user?.email_confirmed_at) throw failed;
    if ((await auth.updateUser({ password: form.password })).error)
      throw failed;
    return { url: "/workspace" };
  }
  if (form.action === "delete") {
    const { client, id } = await identity(req);
    if (req.headers.get("x-confirm-delete") !== "DELETE") throw failed;
    await privileged(client, id, {
      action: "delete-account",
      confirm: "DELETE",
    });
    // The account no longer exists. Clear the local cookies as well.
    await client.auth.signOut({ scope: "local" });
  } else {
    const { client } = await identity(req);
    if ((await client.auth.signOut({ scope: "local" })).error) throw failed;
  }
  return { url: "/auth" };
});
