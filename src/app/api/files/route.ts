import { z } from "zod";
import { identity } from "@/server/auth";
import { body, bytes, route, Problem, privateHeaders } from "@/server/security";
import { readFile } from "@/server/files";
import { validateText } from "@/server/file-policy";
import { privileged } from "@/server/privileged";
export const POST = route(async (req) => {
  const { client, id } = await identity(req);
  const data = await bytes(req, 65536);
  let name = "";
  try {
    name = decodeURIComponent(req.headers.get("x-filename") ?? "");
  } catch {}
  validateText(name, data);
  return privileged(client, id, { action: "upload", name, data });
});
export const DELETE = route(async (req) => {
  const { client, id } = await identity(req);
  const file = await body(req, z.strictObject({ id: z.uuid() }));
  return privileged(client, id, { action: "delete-file", id: file.id });
});
export const GET = route(async (req) => {
  const { client, id } = await identity(req);
  const params = new URL(req.url).searchParams;
  const key = z.uuid().safeParse(params.get("id"));
  if (!key.success) throw new Problem(400, "Invalid file ID.");
  const file = await readFile(client, id, key.data);
  if (params.get("download") === "1")
    return new Response(file.blob, {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/octet-stream",
        "Content-Disposition":
          "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
      },
    });
  return { text: file.text };
});
