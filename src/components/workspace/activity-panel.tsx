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
import type { Progress } from "@/lib/forge-service";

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
  const [planOpen, setPlanOpen] = useState(mode === "agent");
  const [filesOpen, setFilesOpen] = useState(true);
  if (!open) return null;

  const attachments =
    current?.messages.flatMap((m) => m.attachments ?? []) ?? [];
  const uniqueAttachments = Array.from(new Set(attachments));

  return (
    <aside className="activity-panel" aria-label="Activity panel">
      <div className="activity-head">
        <span className="activity-title">
          <Activity size={15} />
          Activity
        </span>
        <button
          className="iconbtn"
          aria-label="Close activity panel"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      <div className="activity-body">
        <section className="activity-section">
          <div className="activity-label">Sync status</div>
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
                      ? "Connecting to cloud…"
                      : "Cloud sync paused"}
              </span>
              {syncState === "error" && (
                <button
                  type="button"
                  className="sync-retry-btn"
                  onClick={onRetrySync}
                >
                  <RefreshCw size={12} />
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
            onClick={() => setPlanOpen(!planOpen)}
            aria-expanded={planOpen}
          >
            {planOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>{mode === "agent" ? "Task plan" : "Session overview"}</span>
          </button>
          {planOpen && (
            <div className="activity-content">
              {busy ? (
                <div className="timeline-item active">
                  <span className="timeline-dot" />
                  <div>
                    <strong>{progress?.stage ?? "Working…"}</strong>
                    <p className="activity-note">
                      Waiting on configured AI runtime.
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
                    Submit a task to inspect its plan and progress.
                  </p>
                )
              ) : (
                <p className="activity-note">
                  {current
                    ? `${current.messages.length} message${current.messages.length === 1 ? "" : "s"} in this thread.`
                    : "Start a conversation to view activity."}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="activity-section">
          <button
            type="button"
            className="activity-collapse"
            onClick={() => setToolsOpen(!toolsOpen)}
            aria-expanded={toolsOpen}
          >
            {toolsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>Tool activity</span>
          </button>
          {toolsOpen && (
            <div className="activity-content">
              <p className="activity-note">
                No execution backend connected. Agent tool runs stay disabled
                until an approved runtime is configured.
              </p>
            </div>
          )}
        </section>

        <section className="activity-section">
          <button
            type="button"
            className="activity-collapse"
            onClick={() => setFilesOpen(!filesOpen)}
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
                      <Paperclip size={13} />
                      <span>{name}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="activity-note">No files attached yet.</p>
              )}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
