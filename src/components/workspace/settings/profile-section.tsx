"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function ProfileSection({
  displayName,
  email,
  onSaveName,
}: {
  displayName: string;
  email: string;
  onSaveName: (name: string) => void;
}) {
  const [draftName, setDraftName] = useState(displayName);
  const [saved, setSaved] = useState(false);

  const initial = (displayName || email || "O").trim()[0]?.toUpperCase() ?? "O";
  const dirty = draftName.trim() !== displayName.trim() && draftName.trim().length > 0;

  function handleSave() {
    const clean = draftName.trim();
    if (!clean) return;
    onSaveName(clean);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="settings-section">
      <h3>Profile</h3>
      <p className="muted">Account identity and display preferences.</p>

      <div className="settings-row">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span
            aria-hidden="true"
            style={{
              width: 36,
              height: 36,
              borderRadius: "999px",
              border: "1px solid var(--color-rule)",
              background: "var(--color-paper-3)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 14,
              fontWeight: 600,
              color: "var(--color-ink)",
              flex: "none",
            }}
          >
            {initial}
          </span>
          <div className="settings-row-info">
            <strong>{displayName || "Member"}</strong>
            <span>{email || "Authenticated via Supabase"}</span>
          </div>
        </div>
        <span className="pill">Verified</span>
      </div>

      <div className="settings-row" style={{ alignItems: "flex-end", gap: 10 }}>
        <label style={{ display: "grid", gap: 6, flex: 1, fontSize: 12.5 }}>
          <span style={{ color: "var(--color-muted)" }}>Display name</span>
          <input
            className="field"
            aria-label="Display name"
            maxLength={100}
            value={draftName}
            onChange={(e) => {
              setSaved(false);
              setDraftName(e.target.value);
            }}
          />
        </label>
        <Button
          variant="outline"
          size="sm"
          disabled={!dirty}
          onClick={handleSave}
        >
          {saved ? "Saved" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
