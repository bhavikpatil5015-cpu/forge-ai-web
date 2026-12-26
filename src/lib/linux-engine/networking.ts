/**
 * Orivelo Linux Engine — Phase 2 Networking Preparation Interface
 *
 * Phase 1 runs completely offline inside the browser WASM runtime.
 * No unrestricted public proxy is implemented and zero paid infrastructure
 * is provisioned. This module documents compatibility and exposes an
 * extensible adapter boundary for Phase 2.
 */

import type {
  LinuxNetworkAdapter,
  LinuxNetworkCapabilities,
} from "./types.ts";

export interface Phase2NetworkEvaluationItem {
  target: string;
  phase1Status: "disabled" | "not-verified";
  phase2Approach: string;
  notes: string;
}

export const PHASE2_NETWORK_EVALUATION: ReadonlyArray<Phase2NetworkEvaluationItem> = [
  {
    target: "Cloudflare Workers WebSocket Relay",
    phase1Status: "disabled",
    phase2Approach: "Authenticated wss:// tunnel via Cloudflare Worker + Durable Object",
    notes:
      "Free tier supports outbound WebSockets & limited Durable Objects; requires strict allowlisting and auth tokens (no open proxy).",
  },
  {
    target: "DNS & HTTPS Connectivity",
    phase1Status: "disabled",
    phase2Approach: "Virtual userspace TCP/IP stack (slirp/fetch relay) over WebSocket",
    notes:
      "Browser sandboxes forbid raw sockets; DNS/HTTPS must transit an authenticated relay with domain allowlists.",
  },
  {
    target: "apk / apt Package Repositories",
    phase1Status: "not-verified",
    phase2Approach: "Allowlisted repository proxy + local OPFS cache",
    notes:
      "Not enabled or claimed working in Phase 1; apk/apt installs require Phase 2 relay and larger rootfs images.",
  },
  {
    target: "npm / pip / git",
    phase1Status: "not-verified",
    phase2Approach: "Phase 2 relay or existing Daytona cloud sandbox for full builds",
    notes:
      "For heavy npm/pip builds today, users can use the existing Daytona Cloud Linux runtime session.",
  },
];

export const DISABLED_NETWORK_CAPABILITIES: LinuxNetworkCapabilities = {
  mode: "disabled",
  available: false,
  supportsDns: false,
  supportsHttps: false,
  supportsPackageManagers: {
    apk: false,
    apt: false,
    npm: false,
    pip: false,
    git: false,
  },
  reason:
    "Phase 1 runs offline in-browser Linux with no external proxy. Networking and package repositories are planned for Phase 2.",
};

/**
 * Honest Phase 1 default adapter: never claims connectivity or creates proxies.
 */
export const disabledLinuxNetworkAdapter: LinuxNetworkAdapter = {
  mode: "disabled",
  getCapabilities(): LinuxNetworkCapabilities {
    return DISABLED_NETWORK_CAPABILITIES;
  },
  async connect() {
    return {
      ok: false,
      error: DISABLED_NETWORK_CAPABILITIES.reason,
    };
  },
  async disconnect() {
    // No active relay in Phase 1.
  },
};
