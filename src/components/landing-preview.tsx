"use client";
import { useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Code2,
  FileCode2,
  FileText,
  FolderOpen,
  GitCommitHorizontal,
  MessageSquare,
  Play,
  ShieldAlert,
  Users,
} from "lucide-react";
import { BRAND } from "@/lib/brand";

type Tab = "studio" | "assistant" | "agent" | "team";

export function LandingPreview() {
  const [tab, setTab] = useState<Tab>("studio");

  return (
    <div className="preview-wrap hero-enter">
      <div className="preview-tabs" role="tablist" aria-label="Workspace preview">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "studio"}
          className={`preview-tab ${tab === "studio" ? "active" : ""}`}
          onClick={() => setTab("studio")}
        >
          <Code2 size={13} />
          Code Studio
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "assistant"}
          className={`preview-tab ${tab === "assistant" ? "active" : ""}`}
          onClick={() => setTab("assistant")}
        >
          <MessageSquare size={13} />
          Assistant
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "agent"}
          className={`preview-tab ${tab === "agent" ? "active" : ""}`}
          onClick={() => setTab("agent")}
        >
          <Bot size={13} />
          Agent
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "team"}
          className={`preview-tab ${tab === "team" ? "active" : ""}`}
          onClick={() => setTab("team")}
        >
          <Users size={13} />
          Dev Team
        </button>
      </div>

      <div className="preview-frame" aria-label={`${BRAND.name} interface preview`}>
        <div className="preview-bar">
          <span className="preview-url">
            orivelo-ai/{tab === "team" ? "dev-team" : tab === "studio" ? "studio" : tab}
          </span>
          <span className="pill">Static preview</span>
        </div>

        <div className="preview-body">
          <div className="preview-side" aria-hidden="true">
            <div className={`preview-side-item ${tab === "studio" ? "active" : ""}`}>
              <Code2 size={13} />
              Code Studio
            </div>
            <div className={`preview-side-item ${tab === "assistant" ? "active" : ""}`}>
              <MessageSquare size={13} />
              Assistant
            </div>
            <div className={`preview-side-item ${tab === "agent" ? "active" : ""}`}>
              <Bot size={13} />
              Agent
            </div>
            <div className={`preview-side-item ${tab === "team" ? "active" : ""}`}>
              <Users size={13} />
              Dev Team
            </div>
            <div className="side-section" style={{ paddingLeft: 8, marginTop: 10 }}>
              {tab === "studio" ? "Explorer" : "Recent"}
            </div>
            {tab === "studio" ? (
              <>
                <div className="preview-side-item">
                  <FolderOpen size={12} />
                  src
                </div>
                <div className="preview-side-item active" style={{ paddingLeft: 18 }}>
                  <FileCode2 size={12} />
                  app.js
                </div>
                <div className="preview-side-item" style={{ paddingLeft: 18 }}>
                  <FileText size={12} />
                  index.html
                </div>
                <div className="preview-side-item" style={{ paddingLeft: 18 }}>
                  <FileText size={12} />
                  styles.css
                </div>
              </>
            ) : (
              <>
                <div className="preview-side-item">API contract notes</div>
                <div className="preview-side-item">Release checklist</div>
                <div className="preview-side-item">Refactor plan</div>
              </>
            )}
          </div>

          <div className="preview-main">
            <div key={tab} className="preview-panel-enter">
            {tab === "studio" && (
              <>
                <div className="preview-studio-bar">
                  <span className="pill">
                    <FileCode2 size={11} /> src/app.js
                  </span>
                  <span className="pill">
                    <GitCommitHorizontal size={11} /> Checkpoint 2
                  </span>
                  <span className="pill pill-success">
                    <Play size={10} /> QuickJS ready
                  </span>
                </div>
                <pre className="preview-code">
                  <code>
                    <span className="pc-muted">1 </span>
                    <span className="pc-kw">export function</span> status(ok, ms) {"{\n"}
                    <span className="pc-muted">2 </span>
                    {"  "}
                    <span className="pc-kw">return</span> ok ? <span className="pc-str">{`\`\${ms}ms\``}</span> : <span className="pc-str">&quot;off&quot;</span>;{"\n"}
                    <span className="pc-muted">3 </span>
                    {"}\n"}
                    <span className="pc-muted">4 </span>
                    console.log(status(<span className="pc-kw">true</span>, 14));
                  </code>
                </pre>
                <div className="preview-strip">
                  <span className="preview-strip-item">
                    <CheckCircle2 size={12} style={{ color: "var(--color-success)" }} />
                    0 errors
                  </span>
                  <span className="preview-strip-item">
                    <AlertTriangle size={12} style={{ color: "var(--color-warning)" }} />
                    Static Cortex checks
                  </span>
                  <span className="preview-strip-item" style={{ marginLeft: "auto" }}>
                    <ShieldAlert size={12} />
                    Shell offline
                  </span>
                </div>
              </>
            )}

            {tab === "assistant" && (
              <>
                <div className="preview-user-msg">
                  Compare client-side QuickJS execution with a remote container sandbox.
                </div>
                <div className="preview-ai-msg">
                  <div className="message-meta">
                    <strong style={{ color: "var(--color-ink)" }}>{BRAND.name}</strong>
                    <span>Assistant</span>
                  </div>
                  <p style={{ margin: "0 0 8px" }}>
                    <strong>QuickJS (WASM)</strong> runs synchronously inside the browser with zero server cost and strict isolation.{" "}
                    <strong>Remote containers</strong> add shell and package installs at higher latency and cost.
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                    Static example. Live replies require a verified account and configured AI runtime.
                  </p>
                </div>
              </>
            )}

            {tab === "agent" && (
              <>
                <div className="preview-user-msg">
                  Break down a frontend refactor into milestones and verification steps.
                </div>
                <div className="preview-timeline">
                  <div className="preview-step">
                    <CheckCircle2 size={14} style={{ color: "var(--color-success)", flex: "none" }} />
                    <span><strong>Analyze:</strong> Map routes, tokens, and state contracts</span>
                  </div>
                  <div className="preview-step">
                    <Clock size={14} style={{ color: "var(--color-accent-text)", flex: "none" }} />
                    <span><strong>Draft:</strong> Outline component edits and responsive rules</span>
                  </div>
                  <div className="preview-step">
                    <Clock size={14} style={{ color: "var(--color-muted)", flex: "none" }} />
                    <span><strong>Verify:</strong> Check typecheck, lint, tests, and overflow</span>
                  </div>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  Structured text planning only. No remote shell execution is simulated.
                </span>
              </>
            )}

            {tab === "team" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>Project brief (7 roles)</strong>
                  <span className="pill">Approval required</span>
                </div>
                <div className="ruled-list">
                  {[
                    ["Team Leader", "Scopes deliverables and milestones"],
                    ["Architect", "Maps module boundaries and data flow"],
                    ["UI/UX Designer", "Defines clarity and hierarchy"],
                    ["Code Reviewer", "Audits correctness and edge cases"],
                  ].map(([role, desc]) => (
                    <div
                      key={role}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 12,
                        padding: "8px 0",
                        fontSize: 12.5,
                      }}
                    >
                      <strong>{role}</strong>
                      <span className="muted">{desc}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
