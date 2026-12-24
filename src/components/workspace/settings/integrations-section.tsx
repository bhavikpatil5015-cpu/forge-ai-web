"use client";

import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw, Terminal, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  readClineEnabled,
  writeClineEnabled,
  selectActiveAgentEngine,
  CLINE_TARGET_SDK_VERSION,
} from "@/lib/engine/cline-adapter";

interface IntegrationStatus {
  cline: {
    sdkTargetVersion: string;
    license: string;
    installedInWorkerBundle: boolean;
    supportedNodeEngine: string;
    fallbackEngine: string;
    reason: string;
    tools: { name: string; requiresApproval: boolean }[];
  };
  openrouter: {
    configured: boolean;
    keyStatus: "configured-server" | "missing";
    activeProvider: string;
    freeOnly: boolean;
    defaultModel: string | null;
    reachable: boolean | null;
    latencyMs: number | null;
    source: string | null;
    freeModelCount: number | null;
    toolCapableFreeCount?: number | null;
    checks?: {
      network: string;
      apiKey: string;
      catalog: string;
      freeModels: string;
      toolCalling: string;
      authenticatedInference: string;
      streaming: string;
      toolExecution: string;
    };
  };
}

export function IntegrationsSection({ userId }: { userId: string }) {
  const [clineEnabled, setClineEnabled] = useState(() => readClineEnabled(userId));
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [testingCline, setTestingCline] = useState(false);
  const [testingOr, setTestingOr] = useState(false);
  const [clineTestMsg, setClineTestMsg] = useState("");
  const [orTestMsg, setOrTestMsg] = useState("");
  const [clineAdvanced, setClineAdvanced] = useState(false);
  const [orAdvanced, setOrAdvanced] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/integrations", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.cline && data?.openrouter) setStatus(data);
      })
      .catch(() => {
        /* Leave honest unavailable state */
      });
    return () => {
      active = false;
    };
  }, []);

  const engine = selectActiveAgentEngine({
    clineEnabled,
    clineRuntimeReady: Boolean(status?.cline.installedInWorkerBundle),
  });

  function toggleCline() {
    const next = !clineEnabled;
    setClineEnabled(next);
    writeClineEnabled(userId, next);
    setClineTestMsg("");
  }

  async function testCline() {
    setTestingCline(true);
    setClineTestMsg("");
    try {
      const res = await fetch("/api/integrations?check=1", { cache: "no-store" });
      if (!res.ok) throw Error("Status check failed");
      const data = (await res.json()) as IntegrationStatus;
      setStatus(data);
      setClineTestMsg(
        data.cline.installedInWorkerBundle
          ? `Connected: @cline/agents ${data.cline.sdkTargetVersion}`
          : `Unavailable in Worker bundle — falling back to Orivelo native engine.`,
      );
    } catch {
      setClineTestMsg("Unable to verify runtime status.");
    } finally {
      setTestingCline(false);
    }
  }

  async function testOpenRouter() {
    setTestingOr(true);
    setOrTestMsg("");
    try {
      const res = await fetch("/api/integrations?check=1", { cache: "no-store" });
      if (!res.ok) throw Error("Check failed");
      const data = (await res.json()) as IntegrationStatus;
      setStatus(data);
      const count = data.openrouter.freeModelCount ?? 0;
      setOrTestMsg(
        data.openrouter.reachable
          ? `Catalog reachable (${data.openrouter.latencyMs} ms, ${count} free models). ${data.openrouter.configured ? "Server key set." : "No server key set."}`
          : `Live catalog unreachable — using verified allowlist fallback.`,
      );
    } catch {
      setOrTestMsg("Unable to reach OpenRouter status check.");
    } finally {
      setTestingOr(false);
    }
  }

  return (
    <div className="settings-section" style={{ gap: 18 }}>
      <div>
        <h3>Integrations</h3>
        <p className="muted">
          Manage agent runtime and model provider configuration.
        </p>
      </div>

      {/* Card A — Cline Agent Runtime */}
      <div className="card task-panel" style={{ display: "grid", gap: 0 }}>
        <div className="settings-row" style={{ borderTop: 0, paddingTop: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Terminal size={17} aria-hidden="true" />
            <div className="settings-row-info">
              <strong>Cline</strong>
              <span>Agent runtime and development tools.</span>
            </div>
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <span style={{ fontSize: 12, color: "var(--color-muted)" }}>
              {clineEnabled ? "On" : "Off"}
            </span>
            <input
              type="checkbox"
              aria-label="Enable Cline agent runtime"
              checked={clineEnabled}
              onChange={toggleCline}
              style={{ width: 16, height: 16, accentColor: "var(--color-ink)" }}
            />
          </label>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Runtime status</strong>
            <span>
              {engine.status === "active"
                ? `Active (@cline/agents ${engine.sdkVersion})`
                : engine.status === "unavailable"
                  ? "Unavailable in Worker bundle · Using Orivelo fallback"
                  : "Disabled · Using Orivelo native Agent engine"}
            </span>
          </div>
          <span className="pill">
            {engine.status === "active"
              ? "Active"
              : engine.status === "unavailable"
                ? "Fallback"
                : "Disabled"}
          </span>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>SDK target</strong>
            <span>
              @cline/agents {status?.cline.sdkTargetVersion ?? CLINE_TARGET_SDK_VERSION} ({status?.cline.license ?? "Apache-2.0"}) · Requires Node {status?.cline.supportedNodeEngine ?? ">=22"}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={testingCline}
            onClick={() => void testCline()}
          >
            <RefreshCw size={12} />
            {testingCline ? "Checking…" : "Test"}
          </Button>
        </div>

        {clineTestMsg && (
          <p className="muted" style={{ fontSize: 12, margin: "8px 0 4px" }}>
            {clineTestMsg}
          </p>
        )}

        <button
          type="button"
          className="settings-row"
          style={{
            background: "transparent",
            borderLeft: 0,
            borderRight: 0,
            borderBottom: 0,
            cursor: "pointer",
            width: "100%",
            textAlign: "left",
          }}
          aria-expanded={clineAdvanced}
          onClick={() => setClineAdvanced((v) => !v)}
        >
          <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--color-muted)" }}>
            Advanced configuration
          </span>
          <ChevronDown
            size={14}
            style={{
              color: "var(--color-muted)",
              transform: clineAdvanced ? "rotate(180deg)" : "none",
            }}
          />
        </button>

        {clineAdvanced && (
          <div style={{ paddingTop: 8, fontSize: 12, color: "var(--color-muted)", display: "grid", gap: 6 }}>
            <p style={{ margin: 0 }}>{status?.cline.reason}</p>
            <p style={{ margin: 0 }}>
              Registered safe tools ({status?.cline.tools.length ?? 0}):{" "}
              {status?.cline.tools.map((t) => t.name).join(", ") || "—"}
            </p>
            <p style={{ margin: 0 }}>
              Unrestricted shell, Python, and host Node.js execution remain disabled.
            </p>
          </div>
        )}
      </div>

      {/* Card B — OpenRouter Model Provider */}
      <div className="card task-panel" style={{ display: "grid", gap: 0 }}>
        <div className="settings-row" style={{ borderTop: 0, paddingTop: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Globe size={17} aria-hidden="true" />
            <div className="settings-row-info">
              <strong>OpenRouter</strong>
              <span>AI models and inference provider.</span>
            </div>
          </div>
          <span className="pill">
            {status?.openrouter.configured ? "Connected" : "No key"}
          </span>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>API key status</strong>
            <span>
              {status?.openrouter.keyStatus === "configured-server"
                ? "Server-managed OPENROUTER_API_KEY configured (never exposed to browser)."
                : "Set OPENROUTER_API_KEY in server/Cloudflare environment secrets."}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={testingOr}
            onClick={() => void testOpenRouter()}
          >
            <RefreshCw size={12} />
            {testingOr ? "Checking…" : "Test"}
          </Button>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Free-only policy</strong>
            <span>
              Verified zero-cost (:free) pricing is enforced before every request.
            </span>
          </div>
          <span className="pill">
            {status?.openrouter.freeOnly !== false ? "Free-only" : "Standard"}
          </span>
        </div>

        {orTestMsg && (
          <p className="muted" style={{ fontSize: 12, margin: "8px 0 4px" }}>
            {orTestMsg}
          </p>
        )}

        <button
          type="button"
          className="settings-row"
          style={{
            background: "transparent",
            borderLeft: 0,
            borderRight: 0,
            borderBottom: 0,
            cursor: "pointer",
            width: "100%",
            textAlign: "left",
          }}
          aria-expanded={orAdvanced}
          onClick={() => setOrAdvanced((v) => !v)}
        >
          <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--color-muted)" }}>
            Advanced configuration
          </span>
          <ChevronDown
            size={14}
            style={{
              color: "var(--color-muted)",
              transform: orAdvanced ? "rotate(180deg)" : "none",
            }}
          />
        </button>

        {orAdvanced && (
          <div style={{ paddingTop: 8, fontSize: 12, color: "var(--color-muted)", display: "grid", gap: 6 }}>
            <p style={{ margin: 0 }}>
              Active provider: {status?.openrouter.activeProvider ?? "none"}
            </p>
            <p style={{ margin: 0 }}>
              Default model: {status?.openrouter.defaultModel ?? "Not configured"}
            </p>
            {status?.openrouter.checks && (
              <p style={{ margin: 0 }}>
                Checks · network: {status.openrouter.checks.network} · key:{" "}
                {status.openrouter.checks.apiKey} · catalog:{" "}
                {status.openrouter.checks.catalog} · inference:{" "}
                {status.openrouter.checks.authenticatedInference} · streaming:{" "}
                {status.openrouter.checks.streaming} · tools:{" "}
                {status.openrouter.checks.toolExecution}
              </p>
            )}
            <p style={{ margin: 0 }}>
              Cline shares the authorized server OpenRouter key — no duplicate key required.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
