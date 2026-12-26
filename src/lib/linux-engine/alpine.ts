/** Opt-in Alpine userspace on the existing offline i686 kernel.
 * Network is host-mediated, GET-only: no guest socket, proxy or server credentials.
 * APK itself resolves dependencies and verifies signed indexes and packages.
 */
import { APK_ARTIFACT_BYTES, APK_CHUNK_BYTES } from "./artifact-range.ts";
import { MAX_DISK_BYTES, type AlpineDiskStore } from "./disk.ts";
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
const MAX_INSTALL_BYTES = 96 * 1024 * 1024;

export interface AlpinePort {
  exec(command: string): Promise<LinuxExecResult>;
  stage(data: ArrayBuffer): Promise<void>; // fixed host9p file /mnt/orivelo-transfer
  fetch(url: string): Promise<RelayFetchResult>;
  fetchArtifact?(url: string): Promise<RelayFetchResult>;
  read?(offset: number, length: number): Promise<ArrayBuffer>;
  loadDisk?: AlpineDiskStore["snapshot"];
  saveDisk?: AlpineDiskStore["saveChunks"];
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
  private indexUpdatedAt = 0;
  private readonly port: AlpinePort;
  private readonly cache: PersistentPackageCache;
  private readonly installBudget: number;
  constructor(port: AlpinePort, cache = new PersistentPackageCache(), installBudget = MAX_INSTALL_BYTES) { this.port = port; this.cache = cache; this.installBudget = installBudget; }
  reset() { this.ready = false; this.setupFailed = false; this.indexUpdatedAt = 0; }

  private async command(cmd: string): Promise<LinuxExecResult> {
    const res = await this.port.exec(cmd);
    if (!res.ok || res.exitCode !== 0 || res.truncated) throw new Error(res.error ?? (res.stdout.trim().slice(-500) || "Guest operation failed."));
    return res;
  }
  private async download(url: string): Promise<ArrayBuffer> {
    const artifact = url.endsWith(".apk") && this.port.fetchArtifact;
    const r = artifact ? await artifact(url) : await this.port.fetch(url);
    if (!r.ok || !r.data || !r.bytes || r.data.byteLength > (artifact ? APK_ARTIFACT_BYTES : LINUX_NETWORK_LIMITS.maxResponseBytes)) {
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
    for (let offset = 0; offset < data.byteLength; offset += APK_CHUNK_BYTES) {
      await this.port.stage(data.slice(offset, offset + APK_CHUNK_BYTES));
      await this.command(`cat /mnt/orivelo-transfer ${offset === 0 ? ">" : ">>"} ${shellQuote(destination)} && rm -f /mnt/orivelo-transfer`);
    }
  }
  async setup(): Promise<string> {
    if (this.ready) return `Alpine ${ALPINE_VERSION} x86 already active.`;
    if (this.setupFailed) throw new Error("Alpine setup was interrupted. Restart local Linux before retrying.");
    // No rootfs fetch, package downloads, or memory overhead until explicit setup.
    const saved = await this.port.loadDisk?.();
    this.setupFailed = true;
    let compressed = true;
    if (saved) {
      await this.command("rm -f /mnt/orivelo-root.tar.gz");
      let first = true;
      for await (const chunk of saved.chunks()) {
        if (first) {
          const header = new Uint8Array(chunk);
          compressed = header[0] === 0x1f && header[1] === 0x8b;
          first = false;
        }
        await this.port.stage(chunk);
        await this.command("cat /mnt/orivelo-transfer >> /mnt/orivelo-root.tar.gz && rm -f /mnt/orivelo-transfer");
      }
    } else await this.put(await this.artifact(ALPINE_ROOT_URL, ALPINE_ROOT_SHA256), "/mnt/orivelo-root.tar.gz");
    const extract = compressed ? `(set -o pipefail; gzip -dc /mnt/orivelo-root.tar.gz | tar xf - -C ${ROOT})` : `tar xf /mnt/orivelo-root.tar.gz -C ${ROOT}`;
    await this.command(`mkdir ${ROOT} && ${extract} && rm -f /mnt/orivelo-root.tar.gz`);
    await this.command(`rm -f /mnt/orivelo-transfer && mkdir -p ${ROOT}/workspace ${ROOT}/dev ${ROOT}/proc ${ROOT}/repo/main/x86 ${ROOT}/repo/community/x86 && touch ${ROOT}/orivelo-empty && mount --bind /workspace ${ROOT}/workspace && mount --bind /dev ${ROOT}/dev && mount --bind /proc ${ROOT}/proc`);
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
    if (Date.now() - this.indexUpdatedAt > 300_000) {
      for (const repo of REPOS) {
        await this.put(await this.download(`${ALPINE_REPOSITORY}/${repo}/x86/APKINDEX.tar.gz`), `${ROOT}/repo/${repo}/x86/APKINDEX.tar.gz`);
      }
      this.indexUpdatedAt = Date.now();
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
        if (total > this.installBudget) throw new Error(`Package plan exceeds the ${this.installBudget / 1024 / 1024} MiB compressed installation budget. Use smaller packages or the existing cloud runtime.`);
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

  async save(): Promise<string> {
    if (!this.ready) throw new Error("Start Alpine before saving its disk.");
    if (!this.port.read || !this.port.saveDisk) throw new Error("Persistent guest disk unavailable.");
    // Exclude bind mounts and transient repositories, not installed files.
    // Avoid gzip inside the emulated CPU: a real 143.5 MiB toolchain
    // exceeded the 180s command timeout even at gzip level 1. Raw tar
    // costs more storage but retains bounded transfers and faster restore.
    try {
      await this.command(`(ulimit -f 524288 && cd ${ROOT} && tar cf /mnt/orivelo-disk.tar.gz --exclude ./workspace --exclude ./dev --exclude ./proc --exclude ./repo .)`);
      const size = Number((await this.command("wc -c < /mnt/orivelo-disk.tar.gz")).stdout.trim());
      if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_DISK_BYTES) throw new Error("Alpine disk exceeds the 256 MiB checkpoint archive limit.");
      await this.port.saveDisk(size, (offset, length) => this.port.read!(offset, length));
      return `Saved Alpine disk (${size} bytes).`;
    } finally { await this.port.exec("rm -f /mnt/orivelo-disk.tar.gz").catch(() => undefined); }
  }
  get active(): boolean { return this.ready; }

  async run(command: string): Promise<LinuxExecResult> {
    await this.setup();
    return this.port.exec(`chroot ${ROOT} /bin/sh -c ${shellQuote("cd /workspace && " + command)}`);
  }

  async fetch(url: string, filename = "download"): Promise<string> {
    const checked = validateRelayUrl(url);
    if (!checked.ok || !checked.url) throw new Error(checked.reason ?? "Blocked HTTPS URL.");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(filename) || filename.includes("..")) throw new Error("Invalid download filename.");
    await this.setup();
    const data = await this.download(checked.url.toString());
    await this.command(`mkdir -p ${ROOT}/root/orivelo-downloads`);
    await this.put(data, `${ROOT}/root/orivelo-downloads/${filename}`);
    return `Downloaded ${data.byteLength} bytes to /root/orivelo-downloads/${filename} inside Alpine.`;
  }
}
