import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checked } from "./database";
import { initialState, type OriveloState } from "@/lib/workspace";
const id = z.string().min(1).max(128);
const message = z.object({
  id,
  role: z.enum(["assistant", "user"]),
  content: z.string().max(64000),
  createdAt: z.int().nonnegative(),
  attachments: z.array(z.string().max(255)).max(20).optional(),
  fileIds: z.array(z.uuid()).max(3).optional(),
  replyTo: id.optional(),
});
const conversation = z.object({
  id,
  title: z.string().min(1).max(512),
  updatedAt: z.int().nonnegative(),
  mode: z.enum(["assistant", "agent"]),
  project: z.string().trim().max(80).optional(),
  pinned: z.boolean().optional(),
  messages: z.array(message).max(2000),
});
export type ConversationContract = z.infer<typeof conversation>;
export type WorkspaceContract = z.infer<typeof saveSchema>;
export const saveSchema = z.object({
  revision: z.int().nonnegative(),
  importing: z.boolean(),
  state: z.object({
    name: z.string().max(100),
    theme: z.enum(["light", "dark"]),
    shareContext: z.boolean().optional(),
    language: z.string().max(48).optional(),
    instructions: z.string().max(1200).optional(),
    tasks: z
      .array(
        z.object({
          id,
          title: z.string().min(1).max(512),
          owner: z.string().max(100),
          done: z.boolean(),
        }),
      )
      .max(500),
    conversations: z.array(conversation).max(500),
  }),
});
export async function readWorkspace(
  client: SupabaseClient,
  id: string,
  known = -1,
  name = "",
) {
  const data = checked(await client.rpc("forge_read", { u: id, known }));
  if (data?.state) {
    const parsed = saveSchema.safeParse({
      revision: data.revision,
      state: data.state,
      importing: false,
    });
    if (!parsed.success) throw new Error("Invalid workspace records");
    data.state = parsed.data.state;
  }
  return (data ?? {
    revision: 0,
    imported: false,
    state: { ...initialState, name: name.slice(0, 100) || "Member" },
  }) as { revision: number; imported: boolean; state: OriveloState };
}
