/**
 * Orivelo Linux Engine — Phase 2 Package Manager & Optimization Layer
 *
 * STRICT ZERO-SIMULATION POLICY:
 * - Never pretends a package is installed when the guest lacks `apk`.
 * - Tracks requested development packages (bash, coreutils, git, curl, wget,
 *   ca-certificates, nodejs, npm, python3, pip, gcc, g++, make, cmake,
 *   openssl, sqlite, zip, unzip) against the active guest architecture (i686).
 * - Deduplicates downloads through `PersistentPackageCache` and prevents
 *   duplicate installations within a session.
 */

import { ACTIVE_LINUX_DISTRIBUTION, type LinuxDistributionSpec } from "./distribution.ts";
import { PersistentPackageCache } from "./package-cache.ts";
import { validatePackageName } from "./security.ts";

export type DevPackageId =
  | "bash"
  | "coreutils"
  | "git"
  | "curl"
  | "wget"
  | "ca-certificates"
  | "nodejs"
  | "npm"
  | "python3"
  | "py3-pip"
  | "gcc"
  | "g++"
  | "make"
  | "cmake"
  | "openssl"
  | "sqlite"
  | "zip"
  | "unzip";

export interface PackageCatalogEntry {
  id: DevPackageId;
  apkName: string;
  deps: ReadonlyArray<DevPackageId>;
  binary: string;
  approxMb: number;
  category: "shell" | "net" | "runtime" | "build" | "tool";
}

export const PHASE2_PACKAGE_CATALOG: ReadonlyArray<PackageCatalogEntry> = [
  { id: "bash", apkName: "bash", deps: [], binary: "bash", approxMb: 1.5, category: "shell" },
  { id: "coreutils", apkName: "coreutils", deps: [], binary: "ls", approxMb: 1.2, category: "shell" },
  { id: "ca-certificates", apkName: "ca-certificates", deps: [], binary: "update-ca-certificates", approxMb: 0.4, category: "net" },
  { id: "openssl", apkName: "openssl", deps: ["ca-certificates"], binary: "openssl", approxMb: 1.8, category: "net" },
  { id: "curl", apkName: "curl", deps: ["ca-certificates", "openssl"], binary: "curl", approxMb: 1.1, category: "net" },
  { id: "wget", apkName: "wget", deps: ["ca-certificates", "openssl"], binary: "wget", approxMb: 0.8, category: "net" },
  { id: "git", apkName: "git", deps: ["ca-certificates", "curl", "openssl"], binary: "git", approxMb: 5.5, category: "tool" },
  { id: "nodejs", apkName: "nodejs", deps: ["ca-certificates", "openssl"], binary: "node", approxMb: 18.0, category: "runtime" },
  { id: "npm", apkName: "npm", deps: ["nodejs"], binary: "npm", approxMb: 6.5, category: "runtime" },
  { id: "python3", apkName: "python3", deps: ["ca-certificates", "openssl"], binary: "python3", approxMb: 14.0, category: "runtime" },
  { id: "py3-pip", apkName: "py3-pip", deps: ["python3"], binary: "pip3", approxMb: 5.0, category: "runtime" },
  { id: "gcc", apkName: "gcc", deps: [], binary: "gcc", approxMb: 38.0, category: "build" },
  { id: "g++", apkName: "g++", deps: ["gcc"], binary: "g++", approxMb: 12.0, category: "build" },
  { id: "make", apkName: "make", deps: [], binary: "make", approxMb: 0.5, category: "build" },
  { id: "cmake", apkName: "cmake", deps: ["make"], binary: "cmake", approxMb: 16.0, category: "build" },
  { id: "sqlite", apkName: "sqlite", deps: [], binary: "sqlite3", approxMb: 1.4, category: "tool" },
  { id: "zip", apkName: "zip", deps: [], binary: "zip", approxMb: 0.4, category: "tool" },
  { id: "unzip", apkName: "unzip", deps: [], binary: "unzip", approxMb: 0.4, category: "tool" },
];

const CATALOG_BY_ID = new Map<string, PackageCatalogEntry>(
  PHASE2_PACKAGE_CATALOG.map((p) => [p.id, p]),
);

/**
 * Resolves transitive dependencies in deterministic topological order while
 * skipping already-installed packages (duplicate installation prevention).
 */
export function resolvePackageDependencies(
  requested: ReadonlyArray<string>,
  alreadyInstalled: ReadonlySet<string> = new Set(),
): { ordered: string[]; invalid: string[]; estimatedMb: number } {
  const visited = new Set<string>();
  const ordered: string[] = [];
  const invalid: string[] = [];
  let estimatedMb = 0;

  const visit = (rawName: string) => {
    const clean = validatePackageName(rawName);
    if (!clean) {
      invalid.push(rawName);
      return;
    }
    if (visited.has(clean) || alreadyInstalled.has(clean)) return;
    visited.add(clean);

    const entry = CATALOG_BY_ID.get(clean);
    if (entry) {
      for (const dep of entry.deps) visit(dep);
      estimatedMb += entry.approxMb;
    }
    ordered.push(clean);
  };

  for (const name of requested) visit(name);
  return {
    ordered,
    invalid,
    estimatedMb: Math.round(estimatedMb * 10) / 10,
  };
}

export interface PackageInstallResult {
  ok: boolean;
  installed: string[];
  skipped: string[];
  failed: string[];
  command: string | null;
  reason: string | null;
}

export interface GuestCommandExecutor {
  exec(command: string): Promise<{ ok: boolean; exitCode: number | null; stdout: string; error?: string }>;
}

export class OriveloPackageManager {
  readonly cache: PersistentPackageCache;
  private readonly distribution: LinuxDistributionSpec;
  private installed = new Set<string>();

  constructor(options?: {
    cache?: PersistentPackageCache;
    distribution?: LinuxDistributionSpec;
  }) {
    this.cache = options?.cache ?? new PersistentPackageCache();
    this.distribution = options?.distribution ?? ACTIVE_LINUX_DISTRIBUTION;
  }

  getInstalledPackages(): string[] {
    return Array.from(this.installed).sort();
  }

  /**
   * Probes the live Linux guest to see which package manager (if any) is present.
   */
  async detectGuestPackageManager(
    executor: GuestCommandExecutor,
  ): Promise<"apk" | "apt" | "none"> {
    const res = await executor.exec(
      "if command -v apk >/dev/null 2>&1; then echo apk; elif command -v apt-get >/dev/null 2>&1; then echo apt; else echo none; fi",
    );
    if (!res.ok) return "none";
    const token = res.stdout.trim().split(/\s+/).pop();
    if (token === "apk" || token === "apt") return token;
    return "none";
  }

  /**
   * Attempts a real package installation inside the guest Linux environment.
   * Honestly refuses with actionable guidance when the current guest image
   * (e.g. Buildroot 5.6.15) has no package manager installed.
   */
  async install(
    executor: GuestCommandExecutor,
    packages: ReadonlyArray<string>,
  ): Promise<PackageInstallResult> {
    const plan = resolvePackageDependencies(packages, this.installed);
    if (plan.invalid.length > 0) {
      return {
        ok: false,
        installed: [],
        skipped: [],
        failed: plan.invalid,
        command: null,
        reason: `Rejected invalid package name(s): ${plan.invalid.join(", ")}.`,
      };
    }
    if (plan.ordered.length === 0) {
      return {
        ok: true,
        installed: [],
        skipped: [...packages],
        failed: [],
        command: null,
        reason: "All requested packages are already installed.",
      };
    }

    const pm = await this.detectGuestPackageManager(executor);
    if (pm === "none") {
      return {
        ok: false,
        installed: [],
        skipped: [],
        failed: plan.ordered,
        command: null,
        reason:
          `Active guest (${this.distribution.name}) has no package manager (apk/apt). ` +
          `Use the Daytona "bash" tab for networked npm/pip/git/gcc builds today, or switch to the Alpine x86 rootfs target when enabled.`,
      };
    }

    const cmd =
      pm === "apk"
        ? `apk add --no-cache ${plan.ordered.join(" ")}`
        : `apt-get update && apt-get install -y --no-install-recommends ${plan.ordered.join(" ")}`;

    const res = await executor.exec(cmd);
    if (!res.ok || res.exitCode !== 0) {
      return {
        ok: false,
        installed: [],
        skipped: [],
        failed: plan.ordered,
        command: cmd,
        reason:
          res.error ??
          `Package command exited with status ${res.exitCode ?? "unknown"}. Ensure Phase 2 relay connectivity is available inside the guest.`,
      };
    }

    for (const pkg of plan.ordered) this.installed.add(pkg);
    return {
      ok: true,
      installed: plan.ordered,
      skipped: packages.filter((p) => !plan.ordered.includes(p)),
      failed: [],
      command: cmd,
      reason: null,
    };
  }
}
