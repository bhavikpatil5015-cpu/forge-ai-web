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

type Tab = "studio" | "assistant" | "agent" | "team";

export function LandingPreview() {
  const [tab, setTab] = useState<Tab>("studio");

  return (
    <div className="preview-wrap hero-enter-delay">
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

      <div className="preview-frame" aria-label="Forge AI interface preview">
        <div className="preview-bar">
          <div className="preview-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <span className="preview-url">
            forge-ai / {tab === "team" ? "dev-team" : tab === "studio" ? "code-studio" : tab}
          </span>
          <span className="pill pill-accent">Static preview</span>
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
            <div className="side-section" style={{ paddingLeft: 8, marginTop: 12 }}>
              {tab === "studio" ? "Explorer" : "Recent"}
            </div>
            {tab === "studio" ? (
              <>
                <div className="preview-side-item">
                  <FolderOpen size={12} />
                  src
                </div>
                <div className="preview-side-item active" style={{ paddingLeft: 20 }}>
                  <FileCode2 size={12} />
                  app.js
                </div>
                <div className="preview-side-item" style={{ paddingLeft: 20 }}>
                  <FileText size={12} />
                  index.html
                </div>
                <div className="preview-side-item" style={{ paddingLeft: 20 }}>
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
                    <span className="pc-kw">export function</span> formatStatus(ok, ms) {"{\n"}
                    <span className="pc-muted">2 </span>
                    {"  "}
                    <span className="pc-kw">return</span> ok ? <span className="pc-str">{`\`ready · \${ms}ms\``}</span> : <span className="pc-str">&quot;offline&quot;</span>;{"\n"}
                    <span className="pc-muted">3 </span>
                    {"}\n"}
                    <span className="pc-muted">4 </span>
                    console.log(formatStatus(<span className="pc-kw">true</span>, 14));
                  </code>
                </pre>
                <div className="preview-strip">
                  <span className="preview-strip-item">
                    <CheckCircle2 size={12} style={{ color: "var(--success)" }} />
                    0 errors
                  </span>
                  <span className="preview-strip-item">
                    <AlertTriangle size={12} style={{ color: "var(--warning)" }} />
                    Static Cortex checks active
                  </span>
                  <span className="preview-strip-item" style={{ marginLeft: "auto" }}>
                    <ShieldAlert size={12} style={{ color: "var(--muted)" }} />
                    Browser-local · shell offline
                  </span>
                </div>
              </>
            )}

            {tab === "assistant" && (
              <>
                <div className="preview-user-msg">
                  Compare client-side QuickJS execution with a remote container sandbox for browser previews.
                </div>
                <div className="preview-ai-msg">
                  <div className="message-meta">
                    <span className="forge-dot" />
                    <span>Forge AI · Assistant</span>
                  </div>
                  <p style={{ margin: "0 0 8px" }}>
                    <strong>QuickJS (WASM)</strong> runs synchronously inside the browser with zero server cost and strict isolation—ideal for small JS checks and pure logic.{" "}
                    <strong>Remote containers</strong> add shell, package install, and Node/Python support at higher latency and operational cost.
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                    Static example · Live replies require a verified account and configured AI runtime.
                  </p>
                </div>
              </>
            )}

            {tab === "agent" && (
              <>
                <div className="preview-user-msg">
                  Break down a frontend refactor into inspectable milestones and verification steps.
                </div>
                <div className="preview-timeline">
                  <div className="preview-step">
                    <CheckCircle2 size={14} style={{ color: "var(--success)", flex: "none" }} />
                    <span><strong>Analyze:</strong> Map routes, shared tokens, and state contracts</span>
                  </div>
                  <div className="preview-step">
                    <Clock size={14} style={{ color: "var(--accent)", flex: "none" }} />
                    <span><strong>Draft:</strong> Outline component edits and responsive rules</span>
                  </div>
                  <div className="preview-step">
                    <Clock size={14} style={{ color: "var(--muted)", flex: "none" }} />
                    <span><strong>Verify:</strong> Check typecheck, lint, tests, and viewport overflow</span>
                  </div>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  Structured text planning only. No remote shell or external tool execution is simulated.
                </span>
              </>
            )}

            {tab === "team" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>Project brief · 7-role board</strong>
                  <span className="pill">Approval required</span>
                </div>
                <div className="grid-2" style={{ gap: 8 }}>
                  {[
                    ["Team Leader", "Scopes deliverables & milestones"],
                    ["Architect", "Maps module boundaries & data flow"],
                    ["UI/UX Designer", "Defines clarity & hierarchy"],
                    ["Code Reviewer", "Audits correctness & edge cases"],
                  ].map(([role, desc]) => (
                    <div
                      key={role}
                      style={{
                        padding: "9px 11px",
                        border: "1px solid var(--line)",
                        borderRadius: "var(--r-md)",
                        background: "var(--bg)",
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>{role}</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>{desc}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
