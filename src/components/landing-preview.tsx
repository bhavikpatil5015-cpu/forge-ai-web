"use client";
import { useState } from "react";
import {
  Bot,
  CheckCircle2,
  Clock,
  MessageSquare,
  Users,
} from "lucide-react";

type Tab = "assistant" | "agent" | "team";

export function LandingPreview() {
  const [tab, setTab] = useState<Tab>("assistant");

  return (
    <div className="preview-wrap hero-enter-delay">
      <div className="preview-tabs" role="tablist" aria-label="Workspace preview">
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
            forge-ai / {tab === "team" ? "dev-team" : tab}
          </span>
          <span className="pill pill-accent">Preview</span>
        </div>

        <div className="preview-body">
          <div className="preview-side" aria-hidden="true">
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
              Threads
            </div>
            <div className="preview-side-item">Launch checklist</div>
            <div className="preview-side-item">API contract notes</div>
            <div className="preview-side-item">Research summary</div>
          </div>

          <div className="preview-main">
            {tab === "assistant" && (
              <>
                <div className="preview-user-msg">
                  Summarize the trade-offs between server-side rendering and static generation for a docs site.
                </div>
                <div className="preview-ai-msg">
                  <div className="message-meta">
                    <span className="forge-dot" />
                    <span>Forge AI · Assistant</span>
                  </div>
                  <p style={{ margin: "0 0 8px" }}>
                    <strong>Static generation</strong> delivers fast edge caching and predictable costs for content that updates infrequently.{" "}
                    <strong>Server rendering</strong> fits personalized views or live data that must be fresh on every request.
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                    Example preview · Actual responses require a verified account and configured AI runtime.
                  </p>
                </div>
              </>
            )}

            {tab === "agent" && (
              <>
                <div className="preview-user-msg">
                  Break down a beta launch plan with milestones and verification steps.
                </div>
                <div className="preview-timeline">
                  <div className="preview-step">
                    <CheckCircle2 size={14} style={{ color: "var(--success)", flex: "none" }} />
                    <span><strong>Plan:</strong> Define audience, scope, and success criteria</span>
                  </div>
                  <div className="preview-step">
                    <Clock size={14} style={{ color: "var(--accent)", flex: "none" }} />
                    <span><strong>Draft:</strong> Produce rollout checklist and user messaging</span>
                  </div>
                  <div className="preview-step">
                    <Clock size={14} style={{ color: "var(--muted)", flex: "none" }} />
                    <span><strong>Verify:</strong> Surface assumptions requiring human review</span>
                  </div>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  Text-only structured planning. No external tool execution is simulated.
                </span>
              </>
            )}

            {tab === "team" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 14 }}>Project brief · 7-role board</strong>
                  <span className="pill">Approval required</span>
                </div>
                <div className="grid-2" style={{ gap: 8 }}>
                  {[
                    ["Team Leader", "Scopes deliverables"],
                    ["Architect", "Maps system boundaries"],
                    ["UI/UX Designer", "Defines interface clarity"],
                    ["Code Reviewer", "Checks quality & edge cases"],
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
