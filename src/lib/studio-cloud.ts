import { api } from "./cloud";
import { browserClient } from "./supabase-browser";
import { createProject, type DevProject } from "./dev-workspace";
import { validTree } from "./archive";
async function client(user: string) {
  const { token } = await api(user, "realtime", "POST");
  return browserClient(async () => token);
}
async function fingerprints(project: DevProject) {
  return Object.fromEntries(
    await Promise.all(
      project.files.map(async (f) => {
        const bytes = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(f.content),
        );
        return [f.path, Array.from(new Uint8Array(bytes)).join(".")];
      }),
    ),
  );
}
export async function push(user: string, p: DevProject, remove = false) {
  const hashes = await fingerprints(p);
  const changes = Object.fromEntries([
    ...p.files
      .filter((f) => p.cloud?.hashes[f.path] !== hashes[f.path])
      .map((f) => [f.path, f.content]),
    ...Object.keys(p.cloud?.hashes ?? {})
      .filter((path) => !Object.hasOwn(hashes, path))
      .map((path) => [path, null]),
  ]);
  const db = await client(user);
  const { data, error } = await db.rpc("studio_push", {
    project_id: p.id,
    title: p.name,
    expected: p.cloud?.revision ?? 0,
    changes: remove ? {} : changes,
    remove_project: remove,
  });
  if (error) throw Error(error.message);
  return remove
    ? { ...p, cloud: undefined }
    : { ...p, cloud: { revision: Number(data), hashes } };
}
export async function restore(user: string) {
  const db = await client(user);
  const { data, error } = await db
    .from("studio_projects")
    .select("id,name,revision,files")
    .eq("owner_id", user);
  if (error) throw Error(error.message);
  return Promise.all(
    data.map(async (row) => {
      const p = createProject(row.name, "blank");
      p.id = row.id;
      p.files = Object.entries(
        row.files as Record<string, { content: string }>,
      ).map(([path, f]) => ({
        path,
        content: f.content,
        updatedAt: Date.now(),
      }));
      if (!validTree(p.files.map((f) => f.path)))
        throw Error("Invalid cloud paths");
      p.checkpoints = [
        { ...p.checkpoints[0], label: "Cloud restore", files: p.files },
      ];
      p.cloud = {
        revision: Number(row.revision),
        hashes: await fingerprints(p),
      };
      return p;
    }),
  );
}
