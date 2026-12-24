/**
 * Orivelo AI — Phase 6.1 Automatic Dependency Management
 *
 * Detects Node.js and Python dependency manifests & lockfiles, chooses the
 * appropriate package manager, computes deterministic lockfile hashes to avoid
 * redundant installs, and flags destructive or high-risk commands.
 */

import type {
  DetectedDependencies,
  NodePackageManager,
} from "../../lib/cloud-runtime/types.ts";

/**
 * Compute a lightweight SHA-256 hex digest using Web Crypto (Workers compatible).
 */
export async function hashContent(content: string): Promise<string> {
  const data = new TextEncoder().encode(content);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Detect project ecosystem, lockfile, package manager, scripts, and install command.
 */
export async function detectDependencies(
  files: ReadonlyArray<{ path: string; content: string }>,
  overrideManager?: NodePackageManager | "pip",
): Promise<DetectedDependencies> {
  const byPath = new Map(files.map((f) => [f.path, f.content]));

  const pkgRaw = byPath.get("package.json");
  if (pkgRaw !== undefined) {
    let scripts: Record<string, string> = {};
    try {
      const parsed = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };
      if (parsed.scripts && typeof parsed.scripts === "object") {
        scripts = parsed.scripts;
      }
    } catch {
      // Invalid package.json is still detected so build diagnostics can report it.
    }

    const hasPnpmLock = byPath.has("pnpm-lock.yaml");
    const hasYarnLock = byPath.has("yarn.lock");
    const hasNpmLock = byPath.has("package-lock.json");

    let packageManager: NodePackageManager = "npm";
    if (overrideManager && overrideManager !== "pip") {
      packageManager = overrideManager;
    } else if (hasPnpmLock) {
      packageManager = "pnpm";
    } else if (hasYarnLock) {
      packageManager = "yarn";
    }

    const lockfilePath = hasPnpmLock
      ? "pnpm-lock.yaml"
      : hasYarnLock
        ? "yarn.lock"
        : hasNpmLock
          ? "package-lock.json"
          : null;

    const hashSource = lockfilePath ? `${pkgRaw}\n---\n${byPath.get(lockfilePath)}` : pkgRaw;
    const lockfileHash = await hashContent(hashSource);

    const installCommand =
      packageManager === "pnpm"
        ? hasPnpmLock
          ? "pnpm install --frozen-lockfile"
          : "pnpm install"
        : packageManager === "yarn"
          ? hasYarnLock
            ? "yarn install --frozen-lockfile"
            : "yarn install"
          : hasNpmLock
            ? "npm ci --no-audit --no-fund"
            : "npm install --no-audit --no-fund";

    return {
      ecosystem: "node",
      packageManager,
      manifestPath: "package.json",
      lockfilePath,
      lockfileHash,
      hasScripts: scripts,
      installCommand,
      requiresVirtualEnv: false,
    };
  }

  const reqRaw = byPath.get("requirements.txt");
  const pyprojectRaw = byPath.get("pyproject.toml");
  if (reqRaw !== undefined || pyprojectRaw !== undefined) {
    const manifestPath = reqRaw !== undefined ? "requirements.txt" : "pyproject.toml";
    const manifestContent = reqRaw ?? pyprojectRaw ?? "";
    const lockfileHash = await hashContent(manifestContent);
    const installCommand =
      reqRaw !== undefined
        ? "python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt"
        : "python3 -m venv .venv && . .venv/bin/activate && pip install -e .";

    return {
      ecosystem: "python",
      packageManager: "pip",
      manifestPath,
      lockfilePath: null,
      lockfileHash,
      hasScripts: {},
      installCommand,
      requiresVirtualEnv: true,
    };
  }

  return {
    ecosystem: "unknown",
    packageManager: null,
    manifestPath: null,
    lockfilePath: null,
    lockfileHash: null,
    hasScripts: {},
    installCommand: null,
    requiresVirtualEnv: false,
  };
}

/**
 * Classifies shell commands that require explicit user authorization before execution.
 */
const HIGH_RISK_COMMAND_PATTERNS = [
  /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|\*|~)/i,
  /\bsudo\b/i,
  /\bchmod\s+777\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bshutdown\b|\breboot\b/i,
  /\bcurl\b[^|]*\|\s*(ba)?sh\b/i,
  /\bwget\b[^|]*\|\s*(ba)?sh\b/i,
  /\bprintenv\b|\benv\s*$/i,
  /\/proc\/.*\/environ/i,
];

export function isHighRiskCommand(command: string): { risk: boolean; reason?: string } {
  for (const pattern of HIGH_RISK_COMMAND_PATTERNS) {
    if (pattern.test(command)) {
      return {
        risk: true,
        reason: "Command matches a destructive, privileged, or credential-exposure pattern.",
      };
    }
  }
  return { risk: false };
}
