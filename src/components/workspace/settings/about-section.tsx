"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

interface DeployInfo {
  version: string;
  shortCommit: string;
  branch: string;
  environment: string;
  builtAt: string;
  dirty?: boolean;
}

export function AboutSection() {
  const [info, setInfo] = useState<DeployInfo | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/version", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.version) setInfo(data);
      })
      .catch(() => {
        /* Leave unavailable state honest */
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="card task-panel">
      <h3>About Orivelo AI</h3>
      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Version</strong>
          <span>
            {info
              ? `v${info.version} · ${info.shortCommit}${info.dirty ? " (local edits)" : ""} · ${info.environment} · ${info.branch}`
              : "Checking live build metadata…"}
          </span>
          {info?.builtAt && (
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              Built {info.builtAt}
            </span>
          )}
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Privacy &amp; Terms</strong>
          <span>Review data handling and usage summary on the home page.</span>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/#legal">View summary</Link>
        </Button>
      </div>
      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Help &amp; feedback</strong>
          <span>Check FAQ for runtime limits and account recovery details.</span>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/#faq">Open FAQ</Link>
        </Button>
      </div>
    </div>
  );
}
