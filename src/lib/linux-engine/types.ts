/**
 * Orivelo Linux Engine — Core Types & Safety Limits
 *
 * Modular browser-native Linux runtime contracts designed for:
 * - Zero additional paid infrastructure (Cloudflare Workers static assets)
 * - Web Worker isolation with batched serial I/O
 * - Android Chrome low-memory reliability
 * - Incremental OPFS / IndexedDB persistence
 * - Strict separation between Phase 1 (local Linux) and Phase 2 (relay networking)
 */

export type LinuxRuntimeState =
  | "uninitialized"
  | "checking"
  | "loading-assets"
  | "booting"
  | "ready"
  | "running"
  | "recovering"
  | "stopping"
  | "stopped"
  | "error"
  | "unavailable";

export type LinuxStorageBackend = "opfs" | "indexeddb" | "memory";

export type LinuxNetworkMode = "disabled" | "wss-relay";

export type LinuxEngineId = "v86";

export const LINUX_LIMITS = {
  /** Cloudflare Workers Static Assets single-file ceiling (25 MiB). */
  cloudflareMaxAssetBytes: 25 * 1024 * 1024,
  /** Guest RAM bounds (MB) tuned for Android Chrome stability. */
  minMemoryMb: 32,
  defaultMemoryMb: 64,
  maxMemoryMb: 128,
  /** Maximum single file size synced into the virtual workspace (256 KiB). */
  maxFileBytes: 262_144,
  /** Maximum files persisted per project workspace. */
  maxFiles: 120,
  /** Maximum aggregate workspace storage per project (8 MiB). */
  maxWorkspaceBytes: 8 * 1024 * 1024,
  /** Maximum captured command output per execution (256 KiB). */
  maxOutputBytes: 262_144,
  /** Default command timeout (ms). */
  defaultTimeoutMs: 30_000,
  /** Hard ceiling for a single command execution (ms). */
  maxTimeoutMs: 180_000,
  /** Boot timeout before reporting recovery/error (ms). */
  bootTimeoutMs: 60_000,
  /** Serial output coalescing window (ms) for 60Hz+ UI responsiveness. */
  terminalFlushIntervalMs: 16,
  /** Maximum serial output bytes buffered before forced flush. */
  terminalFlushBytes: 4096,
  /** Debounce window for batched filesystem events (ms). */
  fsBatchIntervalMs: 120,
  /** Maximum automatic recovery attempts before requiring manual restart. */
  maxRecoveryAttempts: 2,
  /** Base64 chunk size written over serial during file sync. */
  serialSyncChunkChars: 512,
} as const;

export interface LinuxCapabilities {
  webAssembly: boolean;
  webWorker: boolean;
  sharedArrayBuffer: boolean;
  crossOriginIsolated: boolean;
  opfs: boolean;
  indexedDb: boolean;
  cacheApi: boolean;
  subtleCrypto: boolean;
  storageBackend: LinuxStorageBackend;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  isAndroid: boolean;
  isMobile: boolean;
  recommendedMemoryMb: number;
  maxMemoryMb: number;
  supported: boolean;
  unsupportedReason: string | null;
}

export interface LinuxAssetSpec {
  id: "loader" | "wasm" | "bios" | "vgabios" | "kernel";
  file: string;
  url: string;
  expectedBytes: number;
  /** Optional lowercase hex SHA-256 hash verified when provided in manifest. */
  sha256: string | null;
  license: string;
  required: boolean;
}

export interface LinuxAssetManifest {
  version: string;
  engine: LinuxEngineId;
  distribution: string;
  totalExpectedBytes: number;
  assets: LinuxAssetSpec[];
}

export interface LinuxAssetProbeResult {
  available: boolean;
  missing: LinuxAssetSpec[];
  present: Array<LinuxAssetSpec & { contentLength: number | null }>;
  totalBytes: number;
  checkedAt: number;
  reason: string | null;
}

export interface LinuxAssetProgress {
  assetId: LinuxAssetSpec["id"];
  file: string;
  loadedBytes: number;
  totalBytes: number;
  completedAssets: number;
  totalAssets: number;
  cached: boolean;
}

export interface VirtualFileEntry {
  path: string;
  content: string;
  updatedAt: number;
  hash: string;
  byteLength: number;
}

export interface FileSyncDelta {
  upserted: VirtualFileEntry[];
  deleted: string[];
  unchangedCount: number;
}

export interface FileChangeEvent {
  kind: "upsert" | "delete" | "sync" | "clear";
  paths: string[];
  timestamp: number;
}

export interface LinuxExecOptions {
  cwd?: string;
  timeoutMs?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  signal?: AbortSignal;
  /** Explicit user approval required for destructive shell commands. */
  approved?: boolean;
}

export interface LinuxExecResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  cwd: string;
  interrupted: boolean;
  timedOut: boolean;
  truncated: boolean;
  error?: string;
}

export interface LinuxRuntimeMetrics {
  bootTimeMs: number | null;
  assetDownloadBytes: number;
  assetCacheHits: number;
  allocatedMemoryMb: number;
  lastCommandLatencyMs: number | null;
  commandCount: number;
  recoveryCount: number;
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
  memoryPressure: "normal" | "moderate" | "critical" | "unknown";
}

export interface LinuxRuntimeSnapshot {
  state: LinuxRuntimeState;
  sessionKey: string;
  engine: LinuxEngineId;
  distribution: string;
  cwd: string;
  detail: string;
  error: string | null;
  assetsAvailable: boolean | null;
  storageBackend: LinuxStorageBackend;
  networkMode: LinuxNetworkMode;
  metrics: LinuxRuntimeMetrics;
  updatedAt: number;
}

export interface LinuxNetworkCapabilities {
  mode: LinuxNetworkMode;
  available: boolean;
  supportsDns: boolean;
  supportsHttps: boolean;
  supportsPackageManagers: {
    apk: boolean;
    apt: boolean;
    npm: boolean;
    pip: boolean;
    git: boolean;
  };
  reason: string;
}

export interface LinuxNetworkRelayConfig {
  mode: LinuxNetworkMode;
  relayUrl?: string;
  /** Must remain false for unrestricted public proxies. */
  allowPublicTargets?: boolean;
}

export interface LinuxNetworkAdapter {
  readonly mode: LinuxNetworkMode;
  getCapabilities(): LinuxNetworkCapabilities;
  connect(config: LinuxNetworkRelayConfig): Promise<{ ok: boolean; error?: string }>;
  disconnect(): Promise<void>;
}

export type LinuxWorkerRequest =
  | {
      type: "boot";
      memoryMb: number;
      loaderUrl: string;
      assets: {
        wasm: ArrayBuffer;
        bios: ArrayBuffer;
        vgabios: ArrayBuffer;
        kernel: ArrayBuffer;
      };
      cmdline: string;
    }
  | { type: "read-disk"; id: number; offset: number; length: number }
  | { type: "stage-artifact"; id: number; data: ArrayBuffer }
  | { type: "serial-send"; data: string }
  | { type: "interrupt" }
  | { type: "memory-check" }
  | { type: "stop" }
  | { type: "restart" };

export type LinuxWorkerEvent =
  | { type: "state"; state: "booting" | "ready" | "stopped" | "error"; detail: string }
  | { type: "disk-read"; id: number; data?: ArrayBuffer; error?: string }
  | { type: "artifact-staged"; id: number; error?: string }
  | { type: "serial-output"; bytes: Uint8Array }
  | { type: "boot-complete"; bootTimeMs: number }
  | { type: "memory"; heapUsedMb: number | null; heapLimitMb: number | null; allocatedMemoryMb: number }
  | { type: "error"; message: string; recoverable: boolean };

export interface LinuxRuntimeConfig {
  userId: string;
  projectId: string;
  manifest?: LinuxAssetManifest;
  memoryMb?: number;
  storageBackend?: LinuxStorageBackend;
  networkAdapter?: LinuxNetworkAdapter;
  useWorker?: boolean;
}
