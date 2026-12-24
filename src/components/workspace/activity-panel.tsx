"use client";
import { useState } from "react";
import {
  X,
  ChevronRight,
  ChevronDown,
  Paperclip,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Clock,
  Activity,
} from "lucide-react";
import type { Conversation, Mode, Task } from "@/lib/workspace";
import type { SyncState } from "@/lib/cloud";
import type { Progress } from "@/lib/orivelo-service";

export function ActivityPanel({
  open,
  onClose,
  mode,
  current,
  tasks,
  busy,
  progress,
  syncState,
  syncError,
  onRetrySync,
}: {
  open: boolean;
  onClose: () => void;
  mode: Mode;
  current?: Conversation;
  tasks: Task[];
  busy: boolean;
  progress?: Progress;
  syncState: SyncState;
  syncError: string;
  onRetrySync: () => void;
}) {
  const [toolsOpen, setToolsOpen] = useState(true);
  const [planOpen, setPlanOpen] = useState(true);
  const [filesOpen, setFilesOpen] = useState(true);
  if (!open) return null;

  const attachments =
    current?.messages.flatMap((m) => m.attachments ?? []) ?? [];
  const uniqueAttachments = Array.from(new Set(attachments));

  return (
    <aside className="activity-panel" aria-label="Activity panel">
      <div className="activity-head">
        <span className="activity-title">
          <Activity size={14} style={{ color: "var(--accent)" }} />
          Activity
        </span>
        <button
          type="button"
          className="iconbtn"
          aria-label="Close activity panel"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      <div className="activity-body">
        <section className="activity-section">
          <div className="activity-label">Connection</div>
          <div className={`sync-card sync-${syncState}`}>
            <div className="sync-card-row">
              {syncState === "synced" ? (
                <CheckCircle2 size={14} />
              ) : syncState === "error" ? (
                <AlertCircle size={14} />
              ) : (
                <Clock size={14} />
              )}
              <span>
                {syncState === "synced"
                  ? "Cloud synced"
                  : syncState === "saving"
                    ? "Saving changes…"
                    : syncState === "loading"
                      ? "Connecting…"
                      : "Sync paused"}
              </span>
              {syncState === "error" && (
                <button
                  type="button"
                  className="sync-retry-btn"
                  style={{ marginLeft: "auto" }}
                  onClick={onRetrySync}
                >
                  <RefreshCw size={11} />
                  Retry
                </button>
              )}
            </div>
            {syncState === "error" && syncError && (
              <p className="activity-note">{syncError}</p>
            )}
          </div>
        </section>

        <section className="activity-section">
          <button
            type="button"
            className="activity-collapse"
            onClick={() => setPlanOpen((v) => !v)}
            aria-expanded={planOpen}
          >
            {planOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>{mode === "agent" ? "Task timeline" : "Thread info"}</span>
          </button>
          {planOpen && (
            <div className="activity-content">
              {busy ? (
                <div className="timeline-item active">
                  <span className="timeline-dot" />
                  <div>
                    <strong>{progress?.stage ?? "Working…"}</strong>
                    <p className="activity-note">
                      Waiting on configured server runtime.
                    </p>
                  </div>
                </div>
              ) : mode === "agent" ? (
                tasks.length ? (
                  <div className="timeline-list">
                    {tasks.slice(0, 7).map((task) => (
                      <div
                        className={`timeline-item ${task.done ? "done" : ""}`}
                        key={task.id}
                      >
                        <span className="timeline-dot" />
                        <div>
                          <span className="timeline-title">{task.title}</span>
                          <span className="activity-note">{task.owner}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="activity-note">
                    No active tasks yet. Start a request in Agent mode.
                  </p>
                )
              ) : (
                <p className="activity-note">
                  {current
                    ? `${current.messages.length} message${current.messages.length === 1 ? "" : "s"} in this thread.`
                    : "Start a conversation to view details."}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="activity-section">
          <button
            type="button"
            className="activity-collapse"
            onClick={() => setToolsOpen((v) => !v)}
            aria-expanded={toolsOpen}
          >
            {toolsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>Tools &amp; execution</span>
          </button>
          {toolsOpen && (
            <div className="activity-content">
              <span className="pill">Unavailable</span>
              <p className="activity-note" style={{ marginTop: 6 }}>
                No external execution backend is connected. Tool execution
                remains disabled until an approved runtime is configured.
              </p>
            </div>
          )}
        </section>

        <section className="activity-section">
          <button
            type="button"
            className="activity-collapse"
            onClick={() => setFilesOpen((v) => !v)}
            aria-expanded={filesOpen}
          >
            {filesOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>Attachments ({uniqueAttachments.length})</span>
          </button>
          {filesOpen && (
            <div className="activity-content">
              {uniqueAttachments.length ? (
                <div className="activity-files">
                  {uniqueAttachments.map((name) => (
                    <div className="activity-file" key={name}>
                      <Paperclip size={12} aria-hidden="true" />
                      <span>{name}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="activity-note">No attachments in this thread.</p>
              )}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
