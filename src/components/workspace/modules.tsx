import { useState } from "react";
import { Account, Settings } from "./account";
import { Projects } from "./projects";
import type { ForgeState, Update } from "@/lib/workspace";
import { type View } from "@/lib/workspace";
import { names } from "./sidebar";

const skillsCatalog = [
  {
    name: "Research Brief",
    description: "Summarize key findings, open questions, and clear next steps.",
    status: "Template",
  },
  {
    name: "Project Plan",
    description: "Break a goal into milestones, owners, dependencies, and risks.",
    status: "Template",
  },
  {
    name: "Code Review Notes",
    description: "Structure clarity, correctness, and edge-case feedback.",
    status: "Template",
  },
  {
    name: "Writing Editor",
    description: "Tighten drafts for tone, structure, and concise readability.",
    status: "Template",
  },
];

export function Modules({
  view,
  state,
  update,
  clear,
  user,
  isAdmin,
  importLegacy,
  imported,
  email = "",
  avatarUrl = null,
}: {
  view: View;
  state: ForgeState;
  update: Update;
  clear: () => void;
  user: string;
  isAdmin: boolean;
  importLegacy: () => Promise<void>;
  imported: boolean;
  email?: string;
  avatarUrl?: string | null;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  if (view === "skills") {
    return (
      <div className="module-page">
        <div className="module-header">
          <span className="eyebrow">Capabilities</span>
          <h1>Skills</h1>
          <p className="module-intro">
            Reusable prompt and workflow templates. Automated skill execution
            is not enabled on the web runtime.
          </p>
        </div>
        <div className="skills-grid">
          {skillsCatalog.map((skill) => (
            <div className="card skill-card" key={skill.name}>
              <div className="skill-card-head">
                <h3>{skill.name}</h3>
                <span className="pill pill-accent">{skill.status}</span>
              </div>
              <p>{skill.description}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (view === "lab" || view === "operations") {
    return (
      <div className="module-page">
        <div className="module-header">
          <span className="eyebrow">
            {view === "lab" ? "Research notebook" : "Manual approval required"}
          </span>
          <h1>{names[view]}</h1>
          <p className="module-intro">
            {view === "lab"
              ? "Record research notes, experiments, and conclusions. Automated experiments are unavailable."
              : "Save and run approved text-only steps in order. Scheduled jobs and external actions are disabled."}
          </p>
        </div>
        <Projects key={view} user={user} view={view} />
      </div>
    );
  }

  if (view === "settings") {
    return (
      <div className="module-page">
        <div className="module-header">
          <span className="eyebrow">Workspace configuration</span>
          <h1>Settings</h1>
          <p className="module-intro">
            Configure preferences, manage private files, and review privacy
            controls.
          </p>
        </div>
        <Settings
          {...{ user, state, update, imported, importLegacy, clear, isAdmin, email }}
        />
      </div>
    );
  }

  return (
    <div className="module-page">
      <div className="module-header">
        <span className="eyebrow">Your workspace</span>
        <h1>Profile</h1>
      </div>
      <div className="card task-panel" style={{ maxWidth: 560 }}>
        <div className="profile-identity">
          {avatarUrl && !avatarFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt={state.name || "Profile avatar"}
              className="profile-avatar"
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <span className="mark mark-accent profile-avatar-fallback">F</span>
          )}
          <div>
            <strong style={{ fontSize: 15 }}>{state.name}</strong>
            {email && (
              <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
                {email}
              </p>
            )}
          </div>
        </div>
        <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
          <strong>Display name</strong>
          <input
            className="field"
            aria-label="Display name"
            maxLength={100}
            value={state.name}
            onChange={(e) => {
              const name = e.target.value;
              update((s) => (s.name === state.name ? { ...s, name } : s));
            }}
          />
        </label>
        <Account user={user} admin={isAdmin} />
      </div>
    </div>
  );
}
