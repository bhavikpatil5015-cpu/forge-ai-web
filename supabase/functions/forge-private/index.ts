import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { validateText } from "../_shared/text.ts";

const bucket = "forge-private";
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number) =>
  reply({ error: "Operation refused or unavailable." }, status);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
async function read(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(limit);
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return bytes.slice(0, offset);
      if (offset + value.length > limit) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}
Deno.serve(async (request) => {
  try {
    if (request.method !== "POST") return fail(405);
    const token = request.headers
      .get("authorization")
      ?.match(/^Bearer (\S+)$/i)?.[1];
    const url = Deno.env.get("SUPABASE_URL");
    if (!token || url !== "https://xmcbdyslpsnjkkqphpvx.supabase.co")
      return fail(401);
    const options = {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    };
    const auth = createClient(
      url,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      options,
    ).auth;
    const {
      data: { user },
      error,
    } = await auth.getUser(token);
    const allowedProviders = new Set(["email", "google"]);
    const provider = user?.app_metadata?.provider;
    if (
      error ||
      !user?.email_confirmed_at ||
      user.is_anonymous ||
      (provider && !allowedProviders.has(String(provider)))
    )
      return fail(401);
    const owner = user.id;
    const db = createClient(
      url,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      options,
    );
    const storage = db.storage.from(bucket);
    const type = request.headers.get("content-type")?.split(";")[0];
    if (type === "application/octet-stream") {
      const bytes = await read(request, 65536);
      if (!bytes) return fail(413);
      let name: string;
      try {
        name = decodeURIComponent(request.headers.get("x-filename") ?? "");
        validateText(name, bytes);
      } catch {
        return fail(400);
      }
      const id = crypto.randomUUID();
      const reservation = await db.rpc("forge_reserve", {
        u: owner,
        request_id: id,
        operation: "upload",
      });
      if (reservation.error) return fail(503);
      if (reservation.data !== "ok") return fail(429);
      let done = false;
      try {
        const row = await db
          .from("attachments")
          .insert({ user_id: owner, id, name, bytes: bytes.length });
        if (row.error) return fail(503);
        const uploaded = await storage.upload(owner + "/" + id, bytes, {
          contentType: "text/plain",
          upsert: false,
        });
        if (uploaded.error) {
          await db
            .from("attachments")
            .delete()
            .eq("user_id", owner)
            .eq("id", id);
          return fail(503);
        }
        done = true;
        return reply({ id, name });
      } finally {
        await db
          .from("agent_tasks")
          .update({
            status: done ? "done" : "failed",
            finished_at: new Date().toISOString(),
          })
          .eq("user_id", owner)
          .eq("id", id);
      }
    }
    if (type !== "application/json") return fail(415);
    const raw = await read(request, 1024);
    if (!raw) return fail(400);
    let action;
    try {
      action = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return fail(400);
    }
    if (
      action?.action === "delete-file" &&
      typeof action.id === "string" &&
      uuid.test(action.id)
    ) {
      const { data, error } = await db
        .from("attachments")
        .select("id")
        .eq("user_id", owner)
        .eq("id", action.id)
        .maybeSingle();
      if (error || !data) return fail(404);
      if ((await storage.remove([owner + "/" + data.id])).error)
        return fail(503);
      if (
        (
          await db
            .from("attachments")
            .delete()
            .eq("user_id", owner)
            .eq("id", data.id)
        ).error
      )
        return fail(503);
      return reply({ ok: true });
    }
    if (action?.action !== "delete-account" || action.confirm !== "DELETE")
      return fail(400);
    const login = Date.parse(user.last_sign_in_at ?? "");
    if (!Number.isFinite(login) || Date.now() - login > 300000)
      return fail(403);
    // Require the actual verified session to be fresh, even when another
    // device has recently signed in to the same account.
    const { data: claims, error: invalid } = await auth.getClaims(token);
    const sid = claims?.claims.session_id;
    if (invalid || typeof sid !== "string" || !uuid.test(sid)) return fail(403);
    const fresh = await db.rpc("forge_recent_session", { u: owner, sid });
    if (fresh.error || fresh.data !== true) return fail(403);
    if ((await db.auth.admin.signOut(token, "global")).error) return fail(503);
    for (;;) {
      const batch = await storage.list(owner, { limit: 100 });
      if (batch.error) return fail(503);
      if (!batch.data.length) break;
      if (batch.data.some((item) => !uuid.test(item.name))) return fail(503);
      if (
        (
          await storage.remove(
            batch.data.map((item) => owner + "/" + item.name),
          )
        ).error
      )
        return fail(503);
    }
    if ((await db.auth.admin.deleteUser(owner)).error) return fail(503);
    return reply({ ok: true });
  } catch {
    return fail(503);
  }
});
