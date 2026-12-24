"use client";

import { useEffect, useState } from "react";

interface ModelStatus {
  activeProvider: string;
  freeOnly: boolean;
  source: string;
  defaultModel: string | null;
  freeCount: number;
}

export function IntelligenceSection({
  shareContext,
  onToggleContext,
  usage,
}: {
  shareContext: boolean;
  onToggleContext: (next: boolean) => void;
  usage: string;
}) {
  const [status, setStatus] = useState<ModelStatus | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/models", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setStatus({
          activeProvider: String(data.activeProvider ?? "none"),
          freeOnly: Boolean(data.freeOnly),
          source: String(data.source ?? "fallback-allowlist"),
          defaultModel: data.defaultModel ?? null,
          freeCount: Array.isArray(data.models)
            ? data.models.filter((m: { free?: boolean }) => m.free).length
            : 0,
        });
      })
      .catch(() => {
        /* Leave unavailable state honest */
      });
    return () => {
      active = false;
    };
  }, []);

  const providerDetail = status
    ? status.activeProvider === "openrouter"
      ? `OpenRouter active (${status.source === "live-openrouter" ? "live catalog" : "verified allowlist"}, ${status.freeCount} free models)`
      : status.activeProvider === "none"
        ? "No inference key configured in this environment."
        : `${status.activeProvider} active`
    : "Checking provider status…";

  return (
    <div className="card task-panel">
      <h3>Intelligence</h3>
      <p className="muted">
        Server-side model routing, free-only protection, and context privacy.
      </p>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Inference provider</strong>
          <span>{providerDetail}</span>
        </div>
        <span className="pill">
          {status?.freeOnly ? "Free-only" : status ? "Standard" : "…"}
        </span>
      </div>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Model selection</strong>
          <span>
            Independent Assistant and Agent preferences are available directly
            inside the composer model menu. API keys never reach the browser.
          </span>
        </div>
        <span className="pill">Server-managed</span>
      </div>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Recent usage</strong>
          <span>{usage}</span>
        </div>
      </div>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Share conversation &amp; project context</strong>
          <span>
            Include recent messages and project metadata when generating replies.
          </span>
        </div>
        <input
          type="checkbox"
          aria-label="Share conversation context"
          checked={shareContext}
          onChange={(e) => onToggleContext(e.target.checked)}
        />
      </div>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Orivelo Cortex</strong>
          <span>
            Static local project analysis works inside Code Studio. CodeGraph 2.0
            runs in a browser Web Worker.
          </span>
        </div>
        <span className="pill">Local</span>
      </div>
    </div>
  );
}
