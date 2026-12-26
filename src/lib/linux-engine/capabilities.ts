/**
 * Orivelo Linux Engine — Runtime Capability & Memory Budget Detection
 *
 * Prioritizes Android Chrome reliability and low memory consumption.
 * Documents why v86 is selected over alternative browser Linux runtimes.
 */

import { LINUX_LIMITS, type LinuxCapabilities, type LinuxStorageBackend } from "./types.ts";

export interface RuntimeEvaluationEntry {
  id: string;
  license: string;
  openSource: boolean;
  requiresCoopCoep: boolean;
  cloudflareAssetFriendly: boolean;
  androidChromeCompatible: boolean;
  typicalAssetMb: string;
  selected: boolean;
  notes: string;
}

/**
 * Verified Phase 1 evaluation of WebAssembly-based browser Linux runtimes.
 */
export const RUNTIME_EVALUATION_MATRIX: ReadonlyArray<RuntimeEvaluationEntry> = [
  {
    id: "v86",
    license: "BSD-2-Clause",
    openSource: true,
    requiresCoopCoep: false,
    cloudflareAssetFriendly: true,
    androidChromeCompatible: true,
    typicalAssetMb: "7–10 MB (loader + WASM + BIOS + Buildroot bzImage)",
    selected: true,
    notes:
      "Runs inside a standard Web Worker without SharedArrayBuffer/COOP/COEP headers, keeping OAuth, iframes, and live previews intact.",
  },
  {
    id: "cheerpx-webvm",
    license: "Proprietary (commercial license required)",
    openSource: false,
    requiresCoopCoep: true,
    cloudflareAssetFriendly: false,
    androidChromeCompatible: true,
    typicalAssetMb: "30–100+ MB streamed ext2 chunks",
    selected: false,
    notes:
      "Closed-source commercial licensing conflicts with zero-paid-infrastructure requirement; requires COOP/COEP isolation headers.",
  },
  {
    id: "webcontainers",
    license: "Proprietary (StackBlitz)",
    openSource: false,
    requiresCoopCoep: true,
    cloudflareAssetFriendly: false,
    androidChromeCompatible: false,
    typicalAssetMb: "N/A (hosted runtime)",
    selected: false,
    notes:
      "Commercial runtime with COOP/COEP requirement and limited Android Chrome reliability; not a full Linux kernel.",
  },
  {
    id: "container2wasm-qemu",
    license: "Apache-2.0 / GPL-2.0",
    openSource: true,
    requiresCoopCoep: true,
    cloudflareAssetFriendly: false,
    androidChromeCompatible: false,
    typicalAssetMb: "20–60+ MB",
    selected: false,
    notes:
      "High boot latency (20–40s+) and large memory footprint on mobile Android Chrome; several images exceed Cloudflare 25 MiB per-file limit.",
  },
];

interface NavigatorLike {
  userAgent?: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  storage?: {
    getDirectory?: () => Promise<unknown>;
  };
}

interface PerformanceMemoryLike {
  memory?: {
    usedJSHeapSize: number;
    jsHeapSizeLimit: number;
  };
}

/**
 * Computes a conservative guest RAM allocation (MB) tuned for Android Chrome
 * and low-memory devices to prevent browser tab OOM kills.
 */
export function computeMemoryBudget(input: {
  deviceMemoryGb: number | null;
  isAndroid: boolean;
  isMobile: boolean;
  requestedMb?: number;
}): { recommendedMemoryMb: number; maxMemoryMb: number } {
  const { deviceMemoryGb, isAndroid, isMobile, requestedMb } = input;

  let recommended: number = LINUX_LIMITS.defaultMemoryMb;
  let max: number = LINUX_LIMITS.maxMemoryMb;

  if (deviceMemoryGb !== null && deviceMemoryGb <= 2) {
    recommended = 32;
    max = 48;
  } else if (isAndroid || isMobile) {
    if (deviceMemoryGb !== null && deviceMemoryGb >= 6) {
      recommended = 64;
      max = 96;
    } else if (deviceMemoryGb !== null && deviceMemoryGb <= 4) {
      recommended = 48;
      max = 64;
    } else {
      recommended = 48;
      max = 64;
    }
  } else if (deviceMemoryGb !== null && deviceMemoryGb >= 8) {
    recommended = 96;
    max = LINUX_LIMITS.maxMemoryMb;
  }

  if (typeof requestedMb === "number" && Number.isFinite(requestedMb)) {
    recommended = Math.max(
      LINUX_LIMITS.minMemoryMb,
      Math.min(max, Math.round(requestedMb)),
    );
  }

  return { recommendedMemoryMb: recommended, maxMemoryMb: max };
}

export function detectLinuxCapabilities(
  requestedMemoryMb?: number,
): LinuxCapabilities {
  const nav =
    typeof navigator !== "undefined" ? (navigator as NavigatorLike) : undefined;
  const ua = nav?.userAgent ?? "";
  const isAndroid = /Android/i.test(ua);
  const isMobile =
    isAndroid || /iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile/i.test(ua);

  const webAssembly =
    typeof WebAssembly === "object" &&
    typeof WebAssembly.compile === "function" &&
    typeof WebAssembly.instantiate === "function";

  const webWorker = typeof Worker !== "undefined";
  const sharedArrayBuffer = typeof SharedArrayBuffer !== "undefined";
  const crossOriginIsolated =
    typeof globalThis !== "undefined" &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);

  const opfs =
    typeof nav?.storage?.getDirectory === "function";
  const indexedDb = typeof indexedDB !== "undefined";
  const cacheApi = typeof caches !== "undefined";
  const subtleCrypto =
    typeof crypto !== "undefined" &&
    typeof crypto.subtle?.digest === "function";

  const storageBackend: LinuxStorageBackend = opfs
    ? "opfs"
    : indexedDb
      ? "indexeddb"
      : "memory";

  const deviceMemoryGb =
    typeof nav?.deviceMemory === "number" && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;

  const hardwareConcurrency =
    typeof nav?.hardwareConcurrency === "number" &&
    Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;

  const { recommendedMemoryMb, maxMemoryMb } = computeMemoryBudget({
    deviceMemoryGb,
    isAndroid,
    isMobile,
    requestedMb: requestedMemoryMb,
  });

  const supported = webAssembly;
  const unsupportedReason = webAssembly
    ? null
    : "WebAssembly is not available in this browser environment.";

  return {
    webAssembly,
    webWorker,
    sharedArrayBuffer,
    crossOriginIsolated,
    opfs,
    indexedDb,
    cacheApi,
    subtleCrypto,
    storageBackend,
    deviceMemoryGb,
    hardwareConcurrency,
    isAndroid,
    isMobile,
    recommendedMemoryMb,
    maxMemoryMb,
    supported,
    unsupportedReason,
  };
}

export interface MemoryPressureReading {
  heapUsedMb: number | null;
  heapLimitMb: number | null;
  ratio: number | null;
  level: "normal" | "moderate" | "critical" | "unknown";
}

export function classifyMemoryPressure(
  heapUsedMb: number | null,
  heapLimitMb: number | null,
): MemoryPressureReading {
  if (
    heapUsedMb === null ||
    heapLimitMb === null ||
    !Number.isFinite(heapUsedMb) ||
    !Number.isFinite(heapLimitMb) ||
    heapLimitMb <= 0
  ) {
    return {
      heapUsedMb: null,
      heapLimitMb: null,
      ratio: null,
      level: "unknown",
    };
  }
  const ratio = heapUsedMb / heapLimitMb;
  const level: MemoryPressureReading["level"] =
    ratio >= 0.85 ? "critical" : ratio >= 0.65 ? "moderate" : "normal";
  return {
    heapUsedMb: Math.round(heapUsedMb * 10) / 10,
    heapLimitMb: Math.round(heapLimitMb * 10) / 10,
    ratio: Math.round(ratio * 1000) / 1000,
    level,
  };
}

export function readJsMemoryPressure(): MemoryPressureReading {
  const perf =
    typeof performance !== "undefined"
      ? (performance as unknown as PerformanceMemoryLike)
      : undefined;
  if (!perf?.memory) {
    return classifyMemoryPressure(null, null);
  }
  const usedMb = perf.memory.usedJSHeapSize / (1024 * 1024);
  const limitMb = perf.memory.jsHeapSizeLimit / (1024 * 1024);
  return classifyMemoryPressure(usedMb, limitMb);
}
