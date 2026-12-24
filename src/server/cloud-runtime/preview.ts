/**
 * Orivelo AI — Phase 6.1 Dev Server Detection & Live Preview Readiness
 *
 * Automatically detects the right framework start command and port for
 * HTML/CSS/JS, React, Vite, Next.js, Node/Express, FastAPI, and Flask apps.
 * Never reports a preview ready until the server actually responds over HTTP.
 */

import type { DetectedPreviewConfig } from "../../lib/cloud-runtime/types.ts";

/**
 * Detect development server command and port from project files.
 */
export function detectPreviewConfig(
  files: ReadonlyArray<{ path: string; content: string }>,
  override?: { command?: string; port?: number },
): DetectedPreviewConfig {
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const host = "0.0.0.0";

  if (override?.command && override?.port) {
    return {
      framework: "unknown",
      command: override.command,
      port: override.port,
      host,
      healthPath: "/",
    };
  }

  const pkgRaw = byPath.get("package.json");
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      const scripts = pkg.scripts ?? {};

      if (deps.next) {
        const port = override?.port ?? 3000;
        return {
          framework: "nextjs",
          command: override?.command ?? `npx next dev -H ${host} -p ${port}`,
          port,
          host,
          healthPath: "/",
        };
      }
      if (deps.vite) {
        const port = override?.port ?? 5173;
        return {
          framework: "vite",
          command: override?.command ?? `npx vite --host ${host} --port ${port}`,
          port,
          host,
          healthPath: "/",
        };
      }
      if (deps["react-scripts"] || deps.react) {
        const port = override?.port ?? 3000;
        const cmd = scripts.dev
          ? `npm run dev -- --host ${host} --port ${port}`
          : scripts.start
            ? `PORT=${port} HOST=${host} npm start`
            : `npx vite --host ${host} --port ${port}`;
        return {
          framework: "react",
          command: override?.command ?? cmd,
          port,
          host,
          healthPath: "/",
        };
      }
      if (deps.express) {
        const port = override?.port ?? 3000;
        const entry =
          ["server.js", "index.js", "app.js", "src/server.js", "src/index.js"].find((p) =>
            byPath.has(p),
          ) ?? "index.js";
        return {
          framework: "express",
          command: override?.command ?? (scripts.start ? `PORT=${port} npm start` : `PORT=${port} node ${entry}`),
          port,
          host,
          healthPath: "/",
        };
      }
      if (scripts.dev || scripts.start) {
        const port = override?.port ?? 3000;
        return {
          framework: "node",
          command: override?.command ?? (scripts.dev ? `PORT=${port} npm run dev` : `PORT=${port} npm start`),
          port,
          host,
          healthPath: "/",
        };
      }
    } catch {
      // Fall through to Python/static detection.
    }
  }

  const pyEntries = ["main.py", "app.py", "server.py"];
  for (const entry of pyEntries) {
    const content = byPath.get(entry);
    if (!content) continue;
    if (/fastapi|FastAPI/.test(content)) {
      const port = override?.port ?? 8000;
      const moduleName = entry.replace(/\.py$/, "");
      return {
        framework: "fastapi",
        command:
          override?.command ??
          `([ -f .venv/bin/uvicorn ] && .venv/bin/uvicorn || uvicorn) ${moduleName}:app --host ${host} --port ${port}`,
        port,
        host,
        healthPath: "/",
      };
    }
    if (/flask|Flask/.test(content)) {
      const port = override?.port ?? 5000;
      return {
        framework: "flask",
        command:
          override?.command ??
          `FLASK_APP=${entry} ([ -f .venv/bin/flask ] && .venv/bin/flask || flask) run --host=${host} --port=${port}`,
        port,
        host,
        healthPath: "/",
      };
    }
  }

  if (byPath.has("index.html")) {
    const port = override?.port ?? 4173;
    return {
      framework: "static",
      command: override?.command ?? `python3 -m http.server ${port} --bind ${host}`,
      port,
      host,
      healthPath: "/",
    };
  }

  return {
    framework: "unknown",
    command: override?.command ?? `python3 -m http.server ${override?.port ?? 4173} --bind ${host}`,
    port: override?.port ?? 4173,
    host,
    healthPath: "/",
  };
}

/**
 * Probes an HTTP preview URL and returns true only if it responds with a valid
 * HTTP status (< 500).
 */
export async function probePreviewReady(
  previewUrl: string,
  timeoutMs = 3500,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ready: boolean; statusCode: number | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(previewUrl, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
    });
    clearTimeout(timer);
    return { ready: res.status > 0 && res.status < 500, statusCode: res.status };
  } catch {
    clearTimeout(timer);
    return { ready: false, statusCode: null };
  }
}
