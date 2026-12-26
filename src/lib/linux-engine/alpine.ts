/** Opt-in Alpine userspace on the existing offline i686 kernel.
 * Network is host-mediated, GET-only: no guest socket, proxy or server credentials.
 * APK itself resolves dependencies and verifies signed indexes and packages.
 */
import { computeSha256Hex } from "./assets.ts";
import { shellQuote } from "./filesystem.ts";
import { PersistentPackageCache } from "./package-cache.ts";
import { LINUX_NETWORK_LIMITS, validateRelayUrl } from "./security.ts";
import type { RelayFetchResult } from "./network-adapter.ts";
import type { LinuxExecResult } from "./types.ts";

export const ALPINE_VERSION = "3.25.1";
export const ALPINE_REPOSITORY = "https://dl-cdn.alpinelinux.org/alpine/v3.25";
export const ALPINE_ROOT_URL = `${ALPINE_REPOSITORY}/releases/x86/alpine-minirootfs-${ALPINE_VERSION}-x86.tar.gz`;
export const ALPINE_ROOT_SHA256 = "791a9ba30055c227a16aa05a0a21fc8c5c25c148861b0ce238c6082ca892d17e";
const ROOT = "/mnt/orivelo-alpine";
const REPOS = ["main", "community"] as const;
const APK = `chroot ${ROOT} apk --no-network --no-progress --repositories-file /orivelo-empty --repository /repo/main --repository /repo/community`;
const MAX_ARTIFACTS = 64;
const MAX_INSTALL_BYTES = 32 * 1024 * 1024;

export interface AlpinePort {
  exec(command: string): Promise<LinuxExecResult>;
  stage(data: ArrayBuffer): Promise<void>; // fixed host9p file /mnt/orivelo-transfer
  fetch(url: string): Promise<RelayFetchResult>;
}
export function alpinePackageNames(names: readonly string[]): string[] {
  if (!names.length || names.length > 12 || names.some(n => !/^[a-z0-9][a-z0-9._+-]{0,99}$/.test(n) || n.includes(".."))) {
    throw new Error("Supply 1–12 plain Alpine package names (no flags, URLs or shell syntax).");
  }
  return [...new Set(names)];
}
export function parseApkPlan(stdout: string): string[] {
  const paths = stdout.trim().split(/\r?\n/).filter(Boolean);
  if (!paths.length || paths.length > MAX_ARTIFACTS || paths.some(p => !/^\/repo\/(main|community)\/x86\/[a-zA-Z0-9][a-zA-Z0-9._+~-]{0,199}\.apk$/.test(p))) {
    throw new Error("APK dependency plan is empty, oversized or contains an unexpected repository path.");
  }
  return [...new Set(paths)];
}

export class AlpineGuest {
  private ready = false;
  private setupFailed = false;
  private readonly port: AlpinePort;
  private readonly cache: PersistentPackageCache;
  constructor(port: AlpinePort, cache = new PersistentPackageCache()) { this.port = port; this.cache = cache; }
  reset() { this.ready = false; this.setupFailed = false; }

  private async command(cmd: string): Promise<LinuxExecResult> {
    const res = await this.port.exec(cmd);
    if (!res.ok || res.exitCode !== 0 || res.truncated) throw new Error(res.error ?? (res.stdout.trim().slice(-500) || "Guest operation failed."));
    return res;
  }
  private async download(url: string): Promise<ArrayBuffer> {
    const r = await this.port.fetch(url);
    if (!r.ok || !r.data || !r.bytes || r.data.byteLength > LINUX_NETWORK_LIMITS.maxResponseBytes) {
      throw new Error(r.error ?? `Download failed (${r.status}).`);
    }
    return r.data;
  }
  private async artifact(url: string, sha?: string): Promise<ArrayBuffer> {
    // Only pinned release archives and versioned, signed public APKs use this cache.
    const key = `alpine:${url}`;
    const hit = await this.cache.get(key);
    if (hit && await computeSha256Hex(hit.data) === (sha ?? hit.sha256)) return hit.data;
    const data = await this.download(url);
    if (sha && await computeSha256Hex(data) !== sha) throw new Error("Alpine rootfs SHA-256 mismatch.");
    await this.cache.put({ key, url, packageName: url.split("/").pop()!, version: ALPINE_VERSION, arch: "x86", data, expectedSha256: sha });
    return data;
  }
  private async put(data: ArrayBuffer, destination: string): Promise<void> {
    await this.port.stage(data);
    await this.command(`cp /mnt/orivelo-transfer ${shellQuote(destination)} && rm -f /mnt/orivelo-transfer`);
  }
  async setup(): Promise<string> {
    if (this.ready) return `Alpine ${ALPINE_VERSION} x86 already active.`;
    if (this.setupFailed) throw new Error("Alpine setup was interrupted. Restart local Linux before retrying.");
    // No rootfs fetch, package downloads, or memory overhead until explicit setup.
    const data = await this.artifact(ALPINE_ROOT_URL, ALPINE_ROOT_SHA256);
    this.setupFailed = true;
    await this.port.stage(data);
    await this.command(`mkdir ${ROOT} && gzip -t /mnt/orivelo-transfer && gzip -dc /mnt/orivelo-transfer | tar xf - -C ${ROOT}`);
    await this.command(`rm -f /mnt/orivelo-transfer && mkdir -p ${ROOT}/workspace ${ROOT}/repo/main/x86 ${ROOT}/repo/community/x86 && touch ${ROOT}/orivelo-empty && mount --bind /workspace ${ROOT}/workspace && mount --bind /dev ${ROOT}/dev && mount --bind /proc ${ROOT}/proc`);
    const verified = await this.command(`chroot ${ROOT} /bin/sh -c 'cat /etc/alpine-release; apk --version; uname -m'`);
    if (!verified.stdout.includes(ALPINE_VERSION) || !verified.stdout.includes("compiled for x86") || !verified.stdout.includes("i686")) throw new Error("Alpine userspace verification failed.");
    this.ready = true;
    this.setupFailed = false;
    return verified.stdout.trim();
  }

  async add(names: readonly string[]): Promise<string> {
    const packages = alpinePackageNames(names);
    await this.setup();
    const existing = await this.port.exec(`chroot ${ROOT} apk info -e ${packages.join(" ")}`);
    if (existing.ok && existing.exitCode === 0) return "Requested packages already installed in this guest.";
    // Index data is deliberately refreshed, not cached as an immutable package.
    for (const repo of REPOS) {
      await this.put(await this.download(`${ALPINE_REPOSITORY}/${repo}/x86/APKINDEX.tar.gz`), `${ROOT}/repo/${repo}/x86/APKINDEX.tar.gz`);
    }
    // Real APK solver; --simulate prevents attempting any network/download in VM.
    const plan = await this.command(`${APK} fetch --simulate --recursive --url ${packages.join(" ")}`);
    const paths = parseApkPlan(plan.stdout);
    let total = 0;
    const staged: string[] = [];
    try {
      for (const path of paths) {
        const data = await this.artifact(ALPINE_REPOSITORY + path.slice("/repo".length));
        total += data.byteLength;
        if (total > MAX_INSTALL_BYTES) throw new Error("Package plan exceeds the 32 MiB compressed installation budget. Use smaller packages or the existing cloud runtime.");
        staged.push(ROOT + path);
        await this.put(data, ROOT + path);
      }
      // No --allow-untrusted, no signature bypass. APK checks signed packages.
      const result = await this.command(`${APK} add ${packages.join(" ")}`);
      await this.command(`chroot ${ROOT} apk info -e ${packages.join(" ")}`);
      return result.stdout.trim() || "APK verified installation.";
    } finally {
      // Free compressed artifacts from v86's in-memory filesystem. Cached
      // originals remain on disk; interrupted cleanup is recovered by restart.
      for (let i = 0; i < staged.length; i += 4) {
        await this.port.exec("rm -f " + staged.slice(i, i + 4).map(shellQuote).join(" ")).catch(() => undefined);
      }
    }
  }

  async run(command: string): Promise<LinuxExecResult> {
    await this.setup();
    return this.port.exec(`chroot ${ROOT} /bin/sh -c ${shellQuote("cd /workspace && " + command)}`);
  }

  async fetch(url: string): Promise<string> {
    const checked = validateRelayUrl(url);
    if (!checked.ok || !checked.url) throw new Error(checked.reason ?? "Blocked HTTPS URL.");
    const data = await this.download(checked.url.toString());
    await this.put(data, "/mnt/orivelo-download");
    return `Downloaded ${data.byteLength} bytes to /mnt/orivelo-download (temporary guest file).`;
  }
}
