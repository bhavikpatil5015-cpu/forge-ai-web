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
  kado: {
    configured: boolean;
    keyStatus: "configured-server" | "missing";
    activeProvider: string;
    freeOnly: boolean;
    defaultModel: string | null;
    source: string | null;
    availableModelCount: number | null;
    checks?: {
      apiKey: string;
      catalog: string;
      nativeToolCalling: string;
      authenticatedInference: string;
      streaming: string;
      sandboxExecution: string;
    };
  };
}

export function IntegrationsSection({ userId }: { userId: string }) {
  const [clineEnabled, setClineEnabled] = useState(() => readClineEnabled(userId));
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [testingCline, setTestingCline] = useState(false);
  const [testingKado, setTestingKado] = useState(false);
  const [clineTestMsg, setClineTestMsg] = useState("");
  const [kadoTestMsg, setKadoTestMsg] = useState("");
  const [clineAdvanced, setClineAdvanced] = useState(false);
  const [kadoAdvanced, setKadoAdvanced] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/integrations", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.cline && data?.kado) setStatus(data);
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

  async function testKado() {
    setTestingKado(true);
    setKadoTestMsg("");
    try {
      const res = await fetch("/api/integrations?check=1", { cache: "no-store" });
      if (!res.ok) throw Error("Check failed");
      const data = (await res.json()) as IntegrationStatus;
      setStatus(data);
      const count = data.kado.availableModelCount ?? 0;
      setKadoTestMsg(
        data.kado.configured
          ? `Kado configured (${count} available model${count === 1 ? "" : "s"}).`
          : "KADO_API_KEY is not configured on the server.",
      );
    } catch {
      setKadoTestMsg("Unable to reach Kado status check.");
    } finally {
      setTestingKado(false);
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

      {/* Card B — Kado Model Provider */}
      <div className="card task-panel" style={{ display: "grid", gap: 0 }}>
        <div className="settings-row" style={{ borderTop: 0, paddingTop: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Globe size={17} aria-hidden="true" />
            <div className="settings-row-info">
              <strong>Kado</strong>
              <span>Sole active AI inference provider.</span>
            </div>
          </div>
          <span className="pill">
            {status?.kado.configured ? "Connected" : "No key"}
          </span>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>API key status</strong>
            <span>
              {status?.kado.keyStatus === "configured-server"
                ? "Server-managed KADO_API_KEY configured (never exposed to browser)."
                : "Set KADO_API_KEY in server/Cloudflare environment secrets."}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={testingKado}
            onClick={() => void testKado()}
          >
            <RefreshCw size={12} />
            {testingKado ? "Checking…" : "Test"}
          </Button>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Execution mode</strong>
            <span>
              Streaming Kado Managed Free with validated structured-action Sandbox tools.
            </span>
          </div>
          <span className="pill">Free-only</span>
        </div>

        {kadoTestMsg && (
          <p className="muted" style={{ fontSize: 12, margin: "8px 0 4px" }}>
            {kadoTestMsg}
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
          aria-expanded={kadoAdvanced}
          onClick={() => setKadoAdvanced((v) => !v)}
        >
          <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--color-muted)" }}>
            Advanced configuration
          </span>
          <ChevronDown
            size={14}
            style={{
              color: "var(--color-muted)",
              transform: kadoAdvanced ? "rotate(180deg)" : "none",
            }}
          />
        </button>

        {kadoAdvanced && (
          <div style={{ paddingTop: 8, fontSize: 12, color: "var(--color-muted)", display: "grid", gap: 6 }}>
            <p style={{ margin: 0 }}>
              Active provider: {status?.kado.activeProvider ?? "none"}
            </p>
            <p style={{ margin: 0 }}>
              Default model: {status?.kado.defaultModel ?? "Not configured"}
            </p>
            {status?.kado.checks && (
              <p style={{ margin: 0 }}>
                Checks · key: {status.kado.checks.apiKey} · catalog:{" "}
                {status.kado.checks.catalog} · inference:{" "}
                {status.kado.checks.authenticatedInference} · streaming:{" "}
                {status.kado.checks.streaming} · actions:{" "}
                {status.kado.checks.nativeToolCalling}
              </p>
            )}
            <p style={{ margin: 0 }}>
              Cline and Sandbox share the authorized server Kado key — no duplicate key required.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
