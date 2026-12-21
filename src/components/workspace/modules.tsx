import { useState } from "react";
import { Account, Settings } from "./account";
import { Projects } from "./projects";
import { Button } from "@/components/ui/button";
import type { ForgeState, Update } from "@/lib/workspace";
import { type View } from "@/lib/workspace";
import { Sun, Moon, Trash2 } from "lucide-react";
import { names } from "./sidebar";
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
const skillsCatalog = [
  {
    name: "Research Brief",
    description: "Summarize key findings, open questions, and clear next steps.",
    status: "Template ready",
  },
  {
    name: "Project Plan",
    description: "Break a goal into milestones, owners, dependencies, and risks.",
    status: "Template ready",
  },
  {
    name: "Code Review Notes",
    description: "Structure clarity, correctness, and edge-case feedback.",
    status: "Template ready",
  },
  {
    name: "Writing Editor",
    description: "Tighten drafts for tone, structure, and concise readability.",
    status: "Template ready",
  },
];

  return view === "skills" ? (
    <div className="module-page">
      <span className="eyebrow">Capabilities</span>
      <h1>Skills</h1>
      <p className="muted">
        Reusable prompt and workflow templates. Execution requires a connected
        AI runtime.
      </p>
      <div className="skills-grid">
        {skillsCatalog.map((skill) => (
          <div className="card skill-card" key={skill.name}>
            <div className="skill-card-head">
              <h3>{skill.name}</h3>
              <span className="pill">{skill.status}</span>
            </div>
            <p className="muted">{skill.description}</p>
          </div>
        ))}
      </div>
    </div>
  ) : view === "lab" || view === "operations" ? (
    <div className="module-page">
      <span className="eyebrow">
        {view === "lab" ? "Research notebook" : "Manual approval required"}
      </span>
      <h1>{names[view]}</h1>
      <p className="muted">
        {view === "lab"
          ? "Record research, experiments and findings. Automated experiments are unavailable."
          : "Run approved text steps in order. No scheduled jobs or external actions."}
      </p>
      <Projects key={view} user={user} view={view} />
    </div>
  ) : view === "settings" ? (
    <div className="module-page">
      <span className="eyebrow">Preferences</span>
      <h1>Settings</h1>
      <div className="card task-panel" style={{ maxWidth: 600 }}>
        <h3>Appearance</h3>
        <p className="muted">Choose how Forge AI looks on this device.</p>
        <Button
          variant="outline"
          onClick={() =>
            update((s) => ({
              ...s,
              theme: state.theme === "dark" ? "light" : "dark",
            }))
          }
        >
          {state.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}{" "}
          {state.theme === "dark" ? "Switch to light" : "Switch to dark"}
        </Button>
        <hr
          style={{
            border: 0,
            borderTop: "1px solid var(--line)",
            margin: "27px 0",
          }}
        />
        <h3>Cloud history</h3>
        <p className="muted">
          Reset conversations and assignments. Private files and execution logs
          are managed separately.
        </p>
        <Button
          variant="outline"
          onClick={() => {
            if (
              window.confirm(
                "Delete all conversations and reset task assignments?",
              )
            ) {
              clear();
            }
          }}
        >
          <Trash2 size={16} /> Clear conversations and reset tasks
        </Button>
      </div>
      <Settings {...{ user, state, update, imported, importLegacy }} />
    </div>
  ) : (
    <div className="module-page">
      <span className="eyebrow">Your workspace</span>
      <h1>Profile</h1>
      <div className="card task-panel" style={{ maxWidth: 600 }}>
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
            <span className="mark profile-avatar-fallback">✦</span>
          )}
          <div>
            <strong>{state.name}</strong>
            {email && <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{email}</p>}
          </div>
        </div>
        <h3>Display name</h3>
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
        <Account user={user} admin={isAdmin} />
      </div>
    </div>
  );
}
