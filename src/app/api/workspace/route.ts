import { identity } from "@/server/auth";
import { route, body, Problem } from "@/server/security";
import { checked } from "@/server/database";
import { readWorkspace, saveSchema } from "@/server/conversations";
import { decode } from "@/lib/storage";
export const GET = route(async (req) => {
  const { id, user, client } = await identity(req);
  const known = Number(new URL(req.url).searchParams.get("revision") ?? -1);
  return readWorkspace(
    client,
    id,
    Number.isSafeInteger(known) ? known : -1,
    String(
      user.user_metadata.display_name ??
        user.user_metadata.full_name ??
        user.user_metadata.name ??
        "Member",
    ),
  );
});
export const PUT = route(async (req) => {
  const { client } = await identity(req);
  const { revision, state, importing } = await body(
    req,
    saveSchema,
    2 * 1024 * 1024,
  );
  try {
    decode(JSON.stringify(state));
  } catch {
    throw new Problem(400, "Invalid or duplicate records.");
  }
  const next = checked(
    await client.rpc("forge_save_own", {
      expected: revision,
      value: state,
      importing,
    }),
  );
  if (next === -1)
    throw new Problem(409, "Cloud data changed. Refresh and retry.");
  return { revision: next };
});
