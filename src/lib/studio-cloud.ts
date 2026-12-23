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

// Submission only. The database scheduler performs work independently of the page.
export async function checkpointJob(
  user: string,
  p: DevProject,
  action: string,
  id: string,
  parent?: string,
) {
  if (!p.cloud)
    throw Error(
      "Push the project first. Jobs operate on its last cloud revision.",
    );
  const db = await client(user);
  if (action === "list") {
    const { data, error } = await db
      .from("engine_jobs")
      .select("id,state,revision,dependency,attempts,events,metadata")
      .eq("owner_id", user)
      .eq("project_id", p.id);
    if (error) throw Error(error.message);
    return data;
  }
  if (action === "restore") {
    const { data, error } = await db
      .from("engine_jobs")
      .select("checkpoint")
      .eq("owner_id", user)
      .eq("project_id", p.id)
      .eq("id", id)
      .eq("state", "completed")
      .single();
    if (error) throw Error(error.message);
    const files = Object.entries(
      data.checkpoint as Record<string, { content: string }>,
    ).map(([path, f]) => ({ path, content: f.content, updatedAt: Date.now() }));
    if (!validTree(files.map((f) => f.path))) throw Error("Invalid checkpoint");
    return files;
  }
  const { readTask } = await import("./studio-task");
  const task = readTask(user);
  const details = {
    session: localStorage.getItem(JSON.stringify(["runtime", user, p.id])),
    execution:
      task?.project === p.id
        ? {
            id: task.id,
            revision: task.revision,
            state: task.state,
            results: task.results,
          }
        : null,
    research: JSON.parse(
      localStorage.getItem(JSON.stringify(["references", user, p.id])) ?? "[]",
    ),
  };
  for (let attempt = 0; ; attempt++) {
    const { data, error, status } = await db.rpc("engine_task", {
      project: p.id,
      job: id,
      action,
      expected: p.cloud.revision,
      details,
      parent: parent ?? null,
    });
    if (!error) return { id, state: data };
    if (attempt >= 2 || action !== "enqueue" || (status > 0 && status < 500))
      throw Error(error.message);
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
}
