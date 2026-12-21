import { identity } from "@/server/auth";
import { route, body, admin, Problem } from "@/server/security";
import { database, checked } from "@/server/database";
import { runtime } from "@/server/intelligence";
import { z } from "zod";
async function authorize(req: Request) {
  const { id } = await identity(req);
  if (!admin(id)) throw new Problem(403, "Administrator access required.");
  return database();
}
export const GET = route(async (req) => {
  const db = await authorize(req);
  const stats = checked(await db.rpc("forge_stats"));
  const users = await db.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (users.error) throw new Problem(503, "Unable to count accounts.");
  let ai = "Not configured";
  try {
    runtime();
    ai = "Configured · connectivity unverified";
  } catch {}
  return { ...stats, registered: users.data.total, database: "Connected", ai };
});
export const PUT = route(async (req) => {
  const db = await authorize(req);
  const limits = await body(
    req,
    z.object({
      daily: z.int().min(1).max(500),
      concurrent: z.int().min(1).max(4),
    }),
  );
  checked(await db.from("usage_limits").update(limits).eq("singleton", true));
  return { ok: true };
});
