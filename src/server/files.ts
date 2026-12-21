import type { SupabaseClient } from "@supabase/supabase-js";
import { checked } from "./database";
import { Problem } from "./security";
import { validateText } from "./file-policy";
export async function readFile(
  client: SupabaseClient,
  user: string,
  id: string,
) {
  const item = checked(
    await client
      .from("attachments")
      .select("name")
      .eq("user_id", user)
      .eq("id", id)
      .maybeSingle(),
  );
  if (!item) throw new Problem(404, "Attachment unavailable.");
  const blob = checked(
    await client.storage.from("forge-private").download(user + "/" + id),
  );
  if (!blob) throw new Problem(404, "Attachment unavailable.");
  const text = validateText(
    item.name,
    new Uint8Array(await blob.arrayBuffer()),
  );
  return { blob, name: item.name as string, text };
}
export async function documentText(
  client: SupabaseClient,
  user: string,
  id: string,
) {
  return (await readFile(client, user, id)).text;
}
