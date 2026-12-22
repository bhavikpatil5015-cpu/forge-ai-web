"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Database,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api } from "@/lib/cloud";
import { Button } from "@/components/ui/button";

type Stats = {
  registered: number;
  active24h: number;
  calls: number;
  reportedTokens: number | null;
  failures: number;
  agents: number;
  limits: { daily: number; concurrent: number };
  database: string;
  ai: string;
};

export function Dashboard({ user }: { user: string }) {
  const [stats, setStats] = useState<Stats>();
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    api(user, "admin")
      .then((data) => {
        if (live) setStats(data);
      })
      .catch(() => {
        if (live) setNotice("Statistics unavailable.");
      });
    return () => {
      live = false;
    };
  }, [user]);

  const chartMax = stats
    ? Math.max(
        1,
        stats.registered,
        stats.active24h,
        stats.calls,
        stats.agents,
        stats.failures,
      )
    : 1;

  return (
    <main className="module-page">
      <div className="module-header">
        <Link
          href="/workspace"
          className="muted"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            marginBottom: 10,
          }}
        >
          <ArrowLeft size={14} /> Back to workspace
        </Link>
        <div>
          <span className="eyebrow">
            <ShieldCheck size={13} /> Orivelo Console
          </span>
          <h1>Administration</h1>
          <p className="module-intro">
            Live workspace metrics, provider status, and per-user rate limits.
            All figures come directly from server-side administrator endpoints.
          </p>
        </div>
      </div>

      {!stats && !notice && (
        <div className="card task-panel">
          <p className="muted" style={{ margin: 0 }}>
            Loading live telemetry…
          </p>
        </div>
      )}

      {stats && (
        <>
          <div className="console-grid">
            <div className="card kpi-card">
              <span className="kpi-label">
                Registered users <Users size={14} />
              </span>
              <span className="kpi-value">{stats.registered}</span>
            </div>
            <div className="card kpi-card">
              <span className="kpi-label">
                Active (24h) <Activity size={14} />
              </span>
              <span className="kpi-value">{stats.active24h}</span>
            </div>
            <div className="card kpi-card">
              <span className="kpi-label">
                Completed calls <Bot size={14} />
              </span>
              <span className="kpi-value">{stats.calls}</span>
            </div>
            <div className="card kpi-card">
              <span className="kpi-label">
                Failed tasks <AlertTriangle size={14} />
              </span>
              <span className="kpi-value">{stats.failures}</span>
            </div>
          </div>

          <div className="task-grid" style={{ marginBottom: 16 }}>
            <div className="card task-panel">
              <h3>Usage breakdown</h3>
              <p className="muted">
                Reported tokens:{" "}
                <strong style={{ color: "var(--ink)" }}>
                  {stats.reportedTokens ?? "Unavailable"}
                </strong>
              </p>
              <div className="chart-bars" aria-label="Usage metrics chart">
                {[
                  ["Registered", stats.registered],
                  ["Active (24h)", stats.active24h],
                  ["Inference calls", stats.calls],
                  ["Agent & workflow", stats.agents],
                  ["Failures", stats.failures],
                ].map(([label, val]) => {
                  const n = Number(val);
                  return (
                    <div className="chart-bar-row" key={String(label)}>
                      <span className="muted">{label}</span>
                      <div className="chart-track">
                        <div
                          className="chart-fill"
                          style={{ width: `${(n / chartMax) * 100}%` }}
                        />
                      </div>
                      <span className="chart-val">{n}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card task-panel">
              <h3>Service status</h3>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Database size={14} /> Database
                  </strong>
                  <span>Supabase Postgres &amp; RPC layer</span>
                </div>
                <span className="pill pill-success">{stats.database}</span>
              </div>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Server size={14} /> AI runtime
                  </strong>
                  <span>Configured server-side inference provider</span>
                </div>
                <span className="pill pill-accent">{stats.ai}</span>
              </div>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Log streaming &amp; user management</strong>
                  <span>Inspect detailed logs in Cloudflare Observability.</span>
                </div>
                <span className="pill">Unavailable</span>
              </div>
            </div>
          </div>

          <form
            className="card task-panel"
            style={{ maxWidth: 520 }}
            onSubmit={async (e) => {
              e.preventDefault();
              setSaving(true);
              setNotice("");
              const fields = new FormData(e.currentTarget);
              try {
                await api(user, "admin", "PUT", {
                  daily: Number(fields.get("daily")),
                  concurrent: Number(fields.get("concurrent")),
                });
                setNotice("Limits saved.");
              } catch {
                setNotice("Unable to save limits.");
              } finally {
                setSaving(false);
              }
            }}
          >
            <h3>Request limits</h3>
            <p className="muted">
              Enforced server-side via <code>forge_reserve</code> for every user.
            </p>
            <div className="grid-2" style={{ marginBottom: 14 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
                <span>Daily runs per user</span>
                <input
                  className="field"
                  name="daily"
                  type="number"
                  min={1}
                  max={500}
                  required
                  defaultValue={stats.limits.daily}
                />
              </label>
              <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
                <span>Concurrent runs per user</span>
                <input
                  className="field"
                  name="concurrent"
                  type="number"
                  min={1}
                  max={4}
                  required
                  defaultValue={stats.limits.concurrent}
                />
              </label>
            </div>
            <Button type="submit" variant="accent" size="sm" disabled={saving}>
              {saving ? "Saving…" : "Save limits"}
            </Button>
          </form>
        </>
      )}

      {notice && (
        <p role="status" className="auth-status" style={{ maxWidth: 520 }}>
          {notice}
        </p>
      )}
    </main>
  );
}
