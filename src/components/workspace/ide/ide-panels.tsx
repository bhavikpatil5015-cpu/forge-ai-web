"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Info,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  computeDiff,
  diffStats,
  type DevActivityEvent,
  type DevProject,
  type ProjectFile,
} from "@/lib/dev-workspace";
import { analyzeProject, inspect } from "@/lib/cortex";
import type { IdeDiagnosticMarker } from "./monaco-editor";
import type { IdeEditorSettings } from "@/lib/ide/workspace-state";

export function IdeHistorySidebar({
  project,
  activeFile,
  draftContent,
  onSaveCheckpoint,
  onRestoreCheckpoint,
}: {
  project: DevProject;
  activeFile: ProjectFile | null;
  draftContent: string;
  onSaveCheckpoint: (label: string) => void;
  onRestoreCheckpoint: (checkpointId: string) => void;
}) {
  const [label, setLabel] = useState("");
  const [compareId, setCompareId] = useState<string | null>(
    project.checkpoints.at(-1)?.id ?? null,
  );

  const compared = useMemo(
    () =>
      project.checkpoints.find((c) => c.id === compareId) ??
      project.checkpoints.at(-1) ??
      null,
    [project.checkpoints, compareId],
  );

  const fileDiff = useMemo(() => {
    if (!activeFile || !compared) return null;
    const base =
      compared.files.find((f) => f.path === activeFile.path)?.content ?? "";
    const lines = computeDiff(base, draftContent);
    return { lines, stats: diffStats(lines) };
  }, [activeFile, compared, draftContent]);

  return (
    <div className="ide-sidebar-pane">
      <div className="ide-sidebar-header">
        <span className="ide-sidebar-title">History &amp; Diff</span>
      </div>

      <div className="ide-create-bar">
        <input
          className="ide-input"
          placeholder="Checkpoint label…"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onSaveCheckpoint(label);
              setLabel("");
            }
          }}
        />
        <button
          type="button"
          className="btn btn-sm btn-accent"
          onClick={() => {
            onSaveCheckpoint(label);
            setLabel("");
          }}
        >
          <History size={12} /> Save
        </button>
      </div>

      <div className="ide-tree-scroll">
        <div className="ide-cp-list">
          {project.checkpoints
            .slice()
            .reverse()
            .map((cp) => (
              <div
                key={cp.id}
                className={`ide-cp-row ${compareId === cp.id ? "is-active" : ""}`}
              >
                <div className="ide-cp-meta">
                  <div className="ide-cp-name">{cp.label}</div>
                  <div className="ide-cp-sub">
                    {new Date(cp.createdAt).toLocaleString()} · {cp.files.length} files
                  </div>
                </div>
                <div className="ide-cp-actions">
                  <button
                    type="button"
                    className="ide-mini-btn"
                    onClick={() => setCompareId(cp.id)}
                  >
                    Diff
                  </button>
                  <button
                    type="button"
                    className="ide-mini-btn"
                    title="Restore checkpoint"
                    onClick={() => onRestoreCheckpoint(cp.id)}
                  >
                    <RotateCcw size={11} />
                  </button>
                </div>
              </div>
            ))}
        </div>

        {activeFile && fileDiff && (
          <div className="ide-diff-box">
            <div className="ide-diff-head">
              <span className="ide-diff-file">{activeFile.path}</span>
              <span>
                <span className="ide-diff-add">+{fileDiff.stats.added}</span>{" "}
                <span className="ide-diff-del">-{fileDiff.stats.removed}</span>
              </span>
            </div>
            <div className="ide-diff-lines">
              {fileDiff.lines.slice(0, 400).map((line, i) => (
                <div key={i} className={`ide-diff-line is-${line.type}`}>
                  <span className="ide-diff-gutter">
                    {line.type === "add" ? "+" : line.type === "del" ? "−" : " "}
                  </span>
                  <span className="ide-diff-text">{line.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function IdeAnalysisSidebar({ project }: { project: DevProject }) {
  const analysis = useMemo(() => analyzeProject(project.files), [project.files]);
  const summary = useMemo(() => inspect(project.files), [project.files]);

  return (
    <div className="ide-sidebar-pane">
      <div className="ide-sidebar-header">
        <span className="ide-sidebar-title">Project Analysis</span>
      </div>
      <div className="ide-tree-scroll" style={{ padding: 10 }}>
        <div className="ide-stat-grid">
          <div className="ide-stat-card">
            <span>Files</span>
            <strong>{analysis.fileCount}</strong>
          </div>
          <div className="ide-stat-card">
            <span>Lines</span>
            <strong>{analysis.totalLines}</strong>
          </div>
          <div className="ide-stat-card">
            <span>Size</span>
            <strong>{(analysis.totalBytes / 1024).toFixed(1)}k</strong>
          </div>
          <div className="ide-stat-card">
            <span>Tokens</span>
            <strong>{analysis.estimatedTokens}</strong>
          </div>
        </div>

        <div className="ide-analysis-sec">
          <div className="ide-sec-label">Languages</div>
          <div className="ide-chip-wrap">
            {analysis.languages.map((l) => (
              <span key={l.name} className="pill">
                {l.name} ({l.count})
              </span>
            ))}
          </div>
        </div>

        <div className="ide-analysis-sec">
          <div className="ide-sec-label">Dependencies ({analysis.dependencies.length})</div>
          {analysis.dependencies.length ? (
            <div className="ide-chip-wrap">
              {analysis.dependencies.map((d) => (
                <span key={d} className="pill">
                  {d}
                </span>
              ))}
            </div>
          ) : (
            <p className="ide-empty-note" style={{ padding: 0 }}>
              No external dependencies detected.
            </p>
          )}
        </div>

        <details className="ide-analysis-sec">
          <summary className="ide-sec-label" style={{ cursor: "pointer" }}>
            Structure JSON
          </summary>
          <pre className="ide-json-pre">{JSON.stringify(summary, null, 2)}</pre>
        </details>
      </div>
    </div>
  );
}

export function IdeProblemsPanel({
  diagnostics,
  staticFindings,
  onJump,
}: {
  diagnostics: IdeDiagnosticMarker[];
  staticFindings: Array<{
    path: string;
    line: number;
    severity: string;
    message: string;
  }>;
  onJump: (path: string, line: number, column?: number) => void;
}) {
  const total = diagnostics.length + staticFindings.length;
  return (
    <div className="ide-bottom-scroll">
      {total === 0 ? (
        <div className="ide-empty-inline">
          <CheckCircle2 size={14} style={{ color: "var(--success)" }} />
          <span>No problems detected in active files.</span>
        </div>
      ) : (
        <div className="ide-problem-list">
          {diagnostics.map((d, i) => (
            <button
              key={`m:${d.path}:${d.line}:${i}`}
              type="button"
              className="ide-problem-row"
              onClick={() => onJump(d.path, d.line, d.column)}
            >
              {d.severity === "error" ? (
                <ShieldAlert size={13} style={{ color: "var(--danger)", flex: "none" }} />
              ) : d.severity === "warning" ? (
                <AlertTriangle size={13} style={{ color: "var(--warning)", flex: "none" }} />
              ) : (
                <Info size={13} style={{ color: "var(--muted)", flex: "none" }} />
              )}
              <span className="ide-problem-msg">{d.message}</span>
              <span className="ide-problem-loc">
                {d.path}:{d.line}:{d.column}
              </span>
            </button>
          ))}
          {staticFindings.map((f, i) => (
            <button
              key={`c:${f.path}:${f.line}:${i}`}
              type="button"
              className="ide-problem-row"
              onClick={() => onJump(f.path, f.line, 1)}
            >
              {f.severity === "high" ? (
                <ShieldAlert size={13} style={{ color: "var(--danger)", flex: "none" }} />
              ) : f.severity === "warn" ? (
                <AlertTriangle size={13} style={{ color: "var(--warning)", flex: "none" }} />
              ) : (
                <Info size={13} style={{ color: "var(--muted)", flex: "none" }} />
              )}
              <span className="ide-problem-msg">{f.message}</span>
              <span className="ide-problem-loc">
                {f.path}:{f.line}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function IdeOutputPanel({ events }: { events: DevActivityEvent[] }) {
  return (
    <div className="ide-bottom-scroll">
      {events.length === 0 ? (
        <p className="ide-empty-note">
          Genuine workspace activity logs appear here. No simulated output is recorded.
        </p>
      ) : (
        <div className="ide-output-list">
          {events.map((ev) => (
            <div key={ev.id} className="ide-output-row">
              <span className="ide-output-time">
                {new Date(ev.timestamp).toLocaleTimeString()}
              </span>
              <span className="ide-output-stage">[{ev.stage}]</span>
              <span className="ide-output-msg">
                {ev.label}
                {ev.detail ? ` — ${ev.detail}` : ""}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function IdeSettingsModal({
  settings,
  onChange,
  onClose,
}: {
  settings: IdeEditorSettings;
  onChange: (next: IdeEditorSettings) => void;
  onClose: () => void;
}) {
  return (
    <div className="ide-modal-backdrop" onClick={onClose}>
      <div
        className="ide-modal"
        role="dialog"
        aria-modal="true"
        aria-label="IDE Editor Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ide-modal-head">
          <strong>IDE Editor Settings</strong>
          <button type="button" className="ide-icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={14} />
          </button>
        </div>

        <div className="ide-settings-body">
          <label className="ide-setting-row">
            <span>Font size</span>
            <input
              type="number"
              min={10}
              max={24}
              className="ide-input"
              style={{ width: 72 }}
              value={settings.fontSize}
              onChange={(e) =>
                onChange({ ...settings, fontSize: Number(e.target.value) || 13 })
              }
            />
          </label>
          <label className="ide-setting-row">
            <span>Tab size</span>
            <select
              className="ide-input"
              style={{ width: 72 }}
              value={settings.tabSize}
              onChange={(e) =>
                onChange({ ...settings, tabSize: Number(e.target.value) || 2 })
              }
            >
              <option value={2}>2</option>
              <option value={4}>4</option>
              <option value={8}>8</option>
            </select>
          </label>
          <label className="ide-setting-row">
            <span>Word wrap</span>
            <input
              type="checkbox"
              checked={settings.wordWrap === "on"}
              onChange={(e) =>
                onChange({ ...settings, wordWrap: e.target.checked ? "on" : "off" })
              }
            />
          </label>
          <label className="ide-setting-row">
            <span>Minimap</span>
            <input
              type="checkbox"
              checked={settings.minimap}
              onChange={(e) => onChange({ ...settings, minimap: e.target.checked })}
            />
          </label>
          <label className="ide-setting-row">
            <span>Line numbers</span>
            <input
              type="checkbox"
              checked={settings.lineNumbers === "on"}
              onChange={(e) =>
                onChange({ ...settings, lineNumbers: e.target.checked ? "on" : "off" })
              }
            />
          </label>
          <label className="ide-setting-row">
            <span>Bracket pair colorization</span>
            <input
              type="checkbox"
              checked={settings.bracketPairColorization}
              onChange={(e) =>
                onChange({ ...settings, bracketPairColorization: e.target.checked })
              }
            />
          </label>
          <label className="ide-setting-row">
            <span>Auto-save</span>
            <input
              type="checkbox"
              checked={settings.autoSave}
              onChange={(e) => onChange({ ...settings, autoSave: e.target.checked })}
            />
          </label>
          <label className="ide-setting-row">
            <span>Auto-save delay (ms)</span>
            <input
              type="number"
              min={300}
              max={10000}
              step={100}
              className="ide-input"
              style={{ width: 92 }}
              value={settings.autoSaveDelayMs}
              onChange={(e) =>
                onChange({
                  ...settings,
                  autoSaveDelayMs: Math.max(300, Number(e.target.value) || 900),
                })
              }
            />
          </label>
        </div>
      </div>
    </div>
  );
}
