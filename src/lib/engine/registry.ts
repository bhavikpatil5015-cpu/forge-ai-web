import { z } from "zod";
import {
  createProject,
  normalizePath,
  type DevProject,
} from "../dev-workspace.ts";
import * as file from "../dev-tools.ts";
import { validTree } from "../archive.ts";
import { lookup } from "./client.ts";
import { remoteOnly, runtimeTool } from "./runtime.ts";

const graph = [
  "index_project",
  "refresh_index",
  "search_code",
  "find_symbol",
  "find_references",
  "get_dependencies",
  "get_reverse_dependencies",
  "get_related_files",
  "detect_cycles",
  "get_component_tree",
  "get_api_db_map",
  "get_project_structure",
  "analyze_change_impact",
  "analyze_change_impact_detail",
  "get_relevant_context",
  "build_context_pack",
] as const;
const runtime = [
  "runtime_status",
  "create_session",
  "run_script",
  "run_tests",
  "stop_process",
  "get_execution_logs",
  "terminate_session",
  ...remoteOnly,
] as const;
const git = [
  "git_init",
  "git_status",
  "git_diff",
  "git_commit",
  "git_log",
  "git_branch",
  "git_branches",
  "git_checkout",
  "git_merge_preview",
  "git_restore",
] as const;
const mutation = [
  "create_project",
  "create_file",
  "write_file",
  "patch_file",
  "rename_file",
  "delete_file",
  "create_snapshot",
  "restore_snapshot",
] as const;
export const names = [
  ...graph,
  ...runtime,
  ...git,
  ...mutation,
  "cloud_task",
  "list_files",
  "read_file",
  "research",
  "mcp_list",
  "mcp_call",
] as const;
const path = z
  .string()
  .refine((v) => normalizePath(v) === v && !file.isSensitivePath(v));
const schema = z.strictObject({
  tool: z.enum(names),
  path: path.optional(),
  to: path.optional(),
  query: z.string().max(500).default(""),
  content: z.string().max(262144).optional(),
  before: z.string().max(262144).optional(),
  budget: z.int().min(1).max(4096).default(1500),
  args: z.record(z.string(), z.json()).optional(),
});
export type Request = z.input<typeof schema>;
type Context = {
  user: string;
  project: DevProject;
  signal: AbortSignal;
  approve?: (request: Request) => boolean;
  save?: (p: DevProject) => void;
};
type Result = { ok: true; data: unknown } | { ok: false; error: string };
export async function invoke(ctx: Context, input: Request): Promise<Result> {
  try {
    const req = schema.parse(input);
    const { user, project: p, signal } = ctx;
    const { tool, query, content, before } = req;
    signal.throwIfAborted();
    const oneOf = (list: readonly string[]) => list.includes(tool);
    if (oneOf(graph))
      return {
        ok: true,
        data: await lookup(user, p, tool, query, req.budget, signal),
      };
    if (tool === "list_files")
      return {
        ok: true,
        data: {
          files: p.files.map(({ path, updatedAt }) => ({ path, updatedAt })),
          snapshots: p.checkpoints.map(({ id, label }) => ({ id, label })),
        },
      };
    if (tool === "read_file") {
      const f = p.files.find((f) => f.path === req.path);
      if (!f) throw Error("Missing file");
      return { ok: true, data: f };
    }
    if (
      !oneOf([
        "runtime_status",
        "get_execution_logs",
        "git_log",
        "git_status",
        "git_diff",
        "git_branches",
        "git_merge_preview",
        ...remoteOnly,
      ]) &&
      !ctx.approve?.(req)
    )
      throw Error("Explicit approval required");
    if (tool === "run_script" && !req.path) throw Error("Script path required");
    if (oneOf(runtime))
      return {
        ok: true,
        data: await runtimeTool(user, p, tool, req.path ?? "", signal),
      };

    if (tool === "cloud_task" || oneOf(git)) {
      const args = z
        .strictObject({ id: z.uuid().optional(), parent: z.uuid().optional() })
        .parse(req.args ?? {});
      if (
        tool === "cloud_task" &&
        !args.id &&
        !["enqueue", "list", "request"].includes(query)
      )
        throw Error("Task id required");
      const data =
        tool === "cloud_task"
          ? await (
              await import("../studio-cloud")
            ).checkpointJob(
              user,
              p,
              query,
              args.id ?? crypto.randomUUID(),
              args.parent,
            )
          : await (await import("./git.ts")).localGit(user, p, tool, query);
      if (
        tool === "git_restore" ||
        (tool === "cloud_task" && query === "restore")
      ) {
        const files = z
          .array(
            z.object({
              path,
              content: z.string().max(262144),
              updatedAt: z.number(),
            }),
          )
          .max(120)
          .parse(data);
        if (!ctx.save || !validTree(files.map((f) => f.path)))
          throw Error("Cannot restore files");
        const snapshot = file.createCheckpointTool(p, "Before " + tool);
        if (!snapshot.ok) throw Error(snapshot.error);
        signal.throwIfAborted();
        ctx.save({ ...snapshot.project, files, updatedAt: Date.now() });
        return { ok: true, data: { restored: files.length } };
      }
      return { ok: true, data };
    }
    if (oneOf(["mcp_list", "mcp_call", "research"])) {
      const payload =
        tool === "research"
          ? { op: tool, query }
          : tool === "mcp_list"
            ? { op: tool }
            : { op: tool, name: query, args: req.args ?? {}, approved: true };
      const response = await fetch("/api/technical", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "x-forge-user": user },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (tool === "research" && Array.isArray(data.sources)) {
        const refs = data.sources.map((s: { url: string }) => s.url);
        localStorage.setItem(
          JSON.stringify(["references", user, p.id]),
          JSON.stringify(refs),
        );
      }
      return { ok: true, data };
    }
    if (!ctx.save) throw Error("Read only");
    if (tool === "create_project") {
      const project = createProject(query, "blank");
      ctx.save(project);
      return { ok: true, data: { id: project.id } };
    }
    const target = req.path ?? "";
    const text = z.string();
    const result =
      tool === "create_file"
        ? file.createFileTool(p, target, text.parse(content))
        : tool === "write_file"
          ? file.editFileTool(
              p,
              target,
              text.parse(before),
              text.parse(content),
            )
          : tool === "patch_file"
            ? file.applyPatchTool(p, {
                path: target,
                search: text.parse(before),
                replace: text.parse(content),
              })
            : tool === "rename_file"
              ? file.renameFileTool(p, target, path.parse(req.to))
              : tool === "delete_file"
                ? file.deleteFileTool(p, target, { confirmed: true })
                : tool === "create_snapshot"
                  ? file.createCheckpointTool(p, query)
                  : file.restoreCheckpointTool(p, query, { confirmed: true });
    if (!result.ok) throw Error(result.error);
    if (!validTree(result.project.files.map((f) => f.path)))
      throw Error("Invalid project tree");
    ctx.save(result.project);
    return { ok: true, data: result.data };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof z.ZodError ? "Invalid tool parameters" : String(e),
    };
  }
}
