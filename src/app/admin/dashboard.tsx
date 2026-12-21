"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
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
  const [stats, setStats] = useState<Stats>(),
    [notice, setNotice] = useState("");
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
  return (
    <main className="module-page">
      <Link href="/workspace">← Workspace</Link>
      <h1>Administration</h1>
      {stats && (
        <>
          <div className="grid3">
            {Object.entries({
              "Registered users": stats.registered,
              "Users with activity · 24h": stats.active24h,
              "Completed inference calls": stats.calls,
              "Reported tokens": stats.reportedTokens ?? "Unavailable",
              "Agent and workflow runs": stats.agents,
              "Failed tasks": stats.failures,
              Database: stats.database,
              "AI runtime": stats.ai,
            }).map(([label, value]) => (
              <div key={label} className="card feature">
                <h3>{label}</h3>
                <p>{value}</p>
              </div>
            ))}
          </div>
          <form
            className="card task-panel"
            onSubmit={async (e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              try {
                await api(user, "admin", "PUT", {
                  daily: Number(fields.get("daily")),
                  concurrent: Number(fields.get("concurrent")),
                });
                setNotice("Limits saved.");
              } catch {
                setNotice("Unable to save limits.");
              }
            }}
          >
            <label>
              Daily runs per user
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
            <label>
              Concurrent runs per user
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
            <Button>Save limits</Button>
          </form>
        </>
      )}
      <p role="status">{notice}</p>
    </main>
  );
}
