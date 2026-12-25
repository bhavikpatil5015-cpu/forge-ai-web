import { z } from "zod";
import { identity } from "@/server/auth";
import { database } from "@/server/database";
import { body, Problem, route } from "@/server/security";
import {
  DEFAULT_DAYTONA_WORKSPACE_ROOT,
  DaytonaClient,
  DaytonaError,
  isDaytonaConfigured,
  resolveSafeWorkspacePath,
} from "@/server/daytona";
import {
  deleteProjectSandbox,
  ensureProjectSandbox,
  executeInProjectSandbox,
  getProjectPreviewLink,
  getProjectRuntimeStatus,
  installProjectDependencies,
  listProjectSandboxFiles,
  runProjectTestsInSandbox,
  stopProjectSandbox,
  syncProjectFilesToSandbox,
} from "@/server/daytona-bridge";

const projectIdSchema = z.string().trim().min(1).max(100);

const fileEntrySchema = z.object({
  path: z.string().min(1).max(200),
  content: z.string().max(512_000),
});

const actionSchema = z.object({
  action: z.enum([
    "ensure",
    "start",
    "stop",
    "delete",
    "cleanup",
    "exec",
    "list_files",
    "read_file",
    "write_file",
    "delete_file",
    "sync_files",
    "install_deps",
    "run_tests",
    "preview_url",
  ]),
  projectId: projectIdSchema,
  command: z.string().min(1).max(8000).optional(),
  cwd: z.string().max(300).optional(),
  timeoutSeconds: z.number().int().min(1).max(300).optional(),
  approved: z.boolean().optional(),
  path: z.string().max(300).optional(),
  content: z.string().max(512_000).optional(),
  files: z.array(fileEntrySchema).max(200).optional(),
  filePaths: z.array(z.string().max(200)).max(500).optional(),
  packageJsonContent: z.string().max(120_000).optional(),
  port: z.number().int().min(1024).max(65535).optional(),
  language: z.string().trim().min(2).max(40).optional(),
});

function toProblem(err: unknown): never {
  if (err instanceof Problem) throw err;
  if (err instanceof DaytonaError) {
    throw new Problem(err.status, err.message);
  }
  throw new Problem(
    502,
    err instanceof Error ? err.message : "Cloud runtime error.",
  );
}

/**
 * GET /api/cloud/runtime
 * - Without `projectId`: returns Daytona runtime availability & limits.
 * - With `?projectId=<id>`: probes live status for that user's sandbox.
 * - With optional `&previewPort=<port>`: also fetches a signed preview URL.
 */
export const GET = route(async (req) => {
  const { id } = await identity(req);
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId")?.trim() || "default";
  const parsedProject = projectIdSchema.safeParse(projectId);
  if (!parsedProject.success) {
    throw new Problem(400, "Invalid projectId.");
  }

  let serviceClient = null;
  try {
    serviceClient = database();
  } catch {
    // Service role key optional for read-only / isolate-memory mode.
  }

  try {
    const status = await getProjectRuntimeStatus(id, parsedProject.data, {
      serviceClient,
      signal: req.signal,
    });
    const previewPortRaw = url.searchParams.get("previewPort");
    if (previewPortRaw && status.state === "ready") {
      const port = Number(previewPortRaw);
      if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
        const preview = await getProjectPreviewLink(
          id,
          parsedProject.data,
          port,
          { serviceClient, signal: req.signal },
        ).catch(() => null);
        if (preview) {
          return {
            ok: true,
            status: {
              ...status,
              previewUrl: preview.preview.url,
              previewPort: preview.preview.port,
            },
            preview: preview.preview,
          };
        }
      }
    }
    return { ok: true, status };
  } catch (err) {
    toProblem(err);
  }
});

/**
 * POST /api/cloud/runtime
 * Server-authoritative Daytona cloud Linux runtime controller.
 * Reads `DAYTONA_API_KEY` solely from Cloudflare Secrets / server env.
 */
export const POST = route(async (req) => {
  const { id } = await identity(req);
  const input = await body(req, actionSchema);

  if (!isDaytonaConfigured()) {
    throw new Problem(
      503,
      "Daytona runtime is not configured. Add DAYTONA_API_KEY to Cloudflare Secrets to enable cloud Linux sandboxes.",
    );
  }

  let serviceClient = null;
  try {
    serviceClient = database();
  } catch {
    // Gracefully degrade to isolate memory when service role isn't configured.
  }

  try {
    switch (input.action) {
      case "ensure":
      case "start": {
        const res = await ensureProjectSandbox(id, input.projectId, {
          serviceClient,
          language: input.language,
          signal: req.signal,
        });
        return {
          ok: true,
          sandboxId: res.sandbox.id,
          state: res.sandbox.state,
          restored: res.restored,
          workspaceRoot: DEFAULT_DAYTONA_WORKSPACE_ROOT,
          persistenceMode: res.persistenceMode,
        };
      }

      case "stop": {
        return await stopProjectSandbox(id, input.projectId, {
          serviceClient,
          signal: req.signal,
        });
      }

      case "delete":
      case "cleanup": {
        return await deleteProjectSandbox(id, input.projectId, {
          serviceClient,
          signal: req.signal,
        });
      }

      case "exec": {
        if (!input.command?.trim()) {
          throw new Problem(400, "command is required for exec.");
        }
        const exec = await executeInProjectSandbox(
          id,
          input.projectId,
          input.command,
          {
            cwd: input.cwd,
            timeoutSeconds: input.timeoutSeconds,
            approved: input.approved,
            serviceClient,
            signal: req.signal,
          },
        );
        return {
          ok: true,
          sandboxId: exec.sandboxId,
          restored: exec.restored,
          result: exec.result,
        };
      }

      case "list_files": {
        const targetDir = input.path
          ? resolveSafeWorkspacePath(input.path)
          : DEFAULT_DAYTONA_WORKSPACE_ROOT;
        const listed = await listProjectSandboxFiles(
          id,
          input.projectId,
          targetDir,
          { serviceClient, signal: req.signal },
        );
        return { ok: true, ...listed };
      }

      case "read_file": {
        if (!input.path) {
          throw new Problem(400, "path is required for read_file.");
        }
        const abs = resolveSafeWorkspacePath(input.path);
        const { sandbox } = await ensureProjectSandbox(id, input.projectId, {
          serviceClient,
          signal: req.signal,
        });
        const client = new DaytonaClient();
        const content = await client.readFile(sandbox.id, abs, req.signal);
        return { ok: true, sandboxId: sandbox.id, path: input.path, content };
      }

      case "write_file": {
        if (!input.path || typeof input.content !== "string") {
          throw new Problem(400, "path and content are required for write_file.");
        }
        const abs = resolveSafeWorkspacePath(input.path);
        const { sandbox } = await ensureProjectSandbox(id, input.projectId, {
          serviceClient,
          signal: req.signal,
        });
        const client = new DaytonaClient();
        await client.writeFile(sandbox.id, abs, input.content, req.signal);
        return { ok: true, sandboxId: sandbox.id, path: input.path };
      }

      case "delete_file": {
        if (!input.path) {
          throw new Problem(400, "path is required for delete_file.");
        }
        const abs = resolveSafeWorkspacePath(input.path);
        const { sandbox } = await ensureProjectSandbox(id, input.projectId, {
          serviceClient,
          signal: req.signal,
        });
        const client = new DaytonaClient();
        await client.deleteFile(sandbox.id, abs, req.signal);
        return { ok: true, sandboxId: sandbox.id, path: input.path };
      }

      case "sync_files": {
        if (!input.files?.length) {
          throw new Problem(400, "files array is required for sync_files.");
        }
        const synced = await syncProjectFilesToSandbox(
          id,
          input.projectId,
          input.files,
          { serviceClient, signal: req.signal },
        );
        return { ok: true, ...synced };
      }

      case "install_deps": {
        const installed = await installProjectDependencies(
          id,
          input.projectId,
          input.filePaths ?? [],
          {
            commandOverride: input.command,
            serviceClient,
            signal: req.signal,
          },
        );
        return { ok: true, ...installed };
      }

      case "run_tests": {
        const tested = await runProjectTestsInSandbox(
          id,
          input.projectId,
          input.filePaths ?? [],
          {
            packageJsonContent: input.packageJsonContent,
            commandOverride: input.command,
            serviceClient,
            signal: req.signal,
          },
        );
        return { ok: true, ...tested };
      }

      case "preview_url": {
        if (!input.port) {
          throw new Problem(400, "port (1024-65535) is required for preview_url.");
        }
        const preview = await getProjectPreviewLink(
          id,
          input.projectId,
          input.port,
          { serviceClient, signal: req.signal },
        );
        return { ok: true, ...preview };
      }
    }
  } catch (err) {
    toProblem(err);
  }
});

/**
 * DELETE /api/cloud/runtime?projectId=<id>
 * Terminates the user's sandbox for a project and releases capacity.
 */
export const DELETE = route(async (req) => {
  const { id } = await identity(req);
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId")?.trim();
  const parsed = projectIdSchema.safeParse(projectId);
  if (!parsed.success) {
    throw new Problem(400, "Valid projectId query parameter is required.");
  }

  let serviceClient = null;
  try {
    serviceClient = database();
  } catch {
    // Isolate fallback mode.
  }

  try {
    return await deleteProjectSandbox(id, parsed.data, {
      serviceClient,
      signal: req.signal,
    });
  } catch (err) {
    toProblem(err);
  }
});
