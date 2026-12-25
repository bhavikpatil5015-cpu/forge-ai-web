"use client";

import { useState, useMemo } from "react";
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Circle,
  MinusCircle,
  Code2,
  Terminal,
  Download,
  Hammer,
  FlaskConical,
  Eye,
  FileText,
} from "lucide-react";
import type {
  BuildArtifact,
  ChatArtifact,
  ExecutionTimelineStep,
  PreviewArtifact,
  SourceFilesArtifact,
  TerminalArtifact,
  TerminalLogEntry,
  TestsArtifact,
} from "@/lib/artifacts";
import { buildZipBlob } from "@/lib/dev-workspace";

function StepIcon({ status }: { status: ExecutionTimelineStep["status"] }) {
  switch (status) {
    case "done":
      return <CheckCircle2 size={13} className="tl-icon tl-done" aria-hidden="true" />;
    case "failed":
      return <XCircle size={13} className="tl-icon tl-failed" aria-hidden="true" />;
    case "running":
      return <Loader2 size={13} className="tl-icon tl-running" aria-hidden="true" />;
    case "skipped":
      return <MinusCircle size={13} className="tl-icon tl-skipped" aria-hidden="true" />;
    default:
      return <Circle size={12} className="tl-icon tl-pending" aria-hidden="true" />;
  }
}

export function ExecutionTimeline({
  steps,
  defaultOpen = true,
  label = "Execution timeline",
}: {
  steps: ExecutionTimelineStep[];
  defaultOpen?: boolean;
  label?: string;
}) {
  if (!steps.length) return null;
  const completed = steps.filter((s) => s.status === "done").length;
  const failed = steps.filter((s) => s.status === "failed").length;

  return (
    <details className="cloud-timeline" open={defaultOpen}>
      <summary className="cloud-timeline-summary">
        <span>{label}</span>
        <span className="cloud-timeline-meta">
          {completed}/{steps.length} done{failed > 0 ? ` · ${failed} failed` : ""}
        </span>
      </summary>
      <ol className="cloud-timeline-list">
        {steps.map((step) => (
          <li key={step.id} className={`cloud-tl-item tl-${step.status}`}>
            <StepIcon status={step.status} />
            <span className="cloud-tl-label">{step.label}</span>
            {step.detail && <span className="cloud-tl-detail">{step.detail}</span>}
            {typeof step.durationMs === "number" && step.durationMs > 0 && (
              <span className="cloud-tl-time">
                {step.durationMs < 1000
                  ? `${step.durationMs}ms`
                  : `${(step.durationMs / 1000).toFixed(1)}s`}
              </span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function LiveTerminalPreview({
  logs,
  defaultOpen = false,
}: {
  logs: TerminalLogEntry[];
  defaultOpen?: boolean;
}) {
  if (!logs.length) return null;
  return (
    <details className="cloud-logs-panel" open={defaultOpen}>
      <summary>
        <Terminal size={12} aria-hidden="true" />
        <span>
          Terminal logs · {logs.length} command{logs.length === 1 ? "" : "s"}
        </span>
      </summary>
      <div className="cloud-logs-body">
        {logs.map((entry) => (
          <div key={entry.id} className="cloud-log-entry">
            <div className="cloud-log-cmd">
              <span>$ {entry.command}</span>
              <span
                className={`cloud-exit ${entry.exitCode === 0 ? "ok" : "err"}`}
              >
                exit {entry.exitCode ?? "?"}
              </span>
            </div>
            {entry.stdout && <pre className="cloud-log-out">{entry.stdout}</pre>}
            {entry.stderr && <pre className="cloud-log-err">{entry.stderr}</pre>}
          </div>
        ))}
      </div>
    </details>
  );
}

type PanelTab = "preview" | "files" | "terminal" | "build" | "tests";

export function ChatArtifactsPanel({
  artifacts,
  onOpenIde,
}: {
  artifacts: ChatArtifact[];
  userId?: string;
  onOpenIde?: (projectId: string, filePath?: string) => void;
}) {
  const previewArt = artifacts.find((a): a is PreviewArtifact => a.kind === "preview");
  const filesArt = artifacts.find((a): a is SourceFilesArtifact => a.kind === "files");
  const terminalArt = artifacts.find((a): a is TerminalArtifact => a.kind === "terminal");
  const buildArt = artifacts.find((a): a is BuildArtifact => a.kind === "build");
  const testsArt = artifacts.find((a): a is TestsArtifact => a.kind === "tests");

  const [tab, setTab] = useState<PanelTab>(
    filesArt ? "files" : previewArt ? "preview" : terminalArt ? "terminal" : buildArt ? "build" : "tests",
  );
  const [selectedFile, setSelectedFile] = useState<string>(filesArt?.files[0]?.path ?? "");

  const activeFileObj = useMemo(
    () => filesArt?.files.find((f) => f.path === selectedFile) ?? filesArt?.files[0] ?? null,
    [filesArt, selectedFile],
  );

  if (!artifacts.length) return null;

  function handleDownload() {
    if (!filesArt) return;
    const now = Date.now();
    const blob = buildZipBlob(
      filesArt.files.map((f) => ({
        path: f.path,
        content: f.content,
        updatedAt: now,
      })),
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filesArt.projectId}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const projectId =
    filesArt?.projectId || previewArt?.projectId || terminalArt?.projectId;

  return (
    <div className="cloud-artifact-card">
      <div className="cloud-artifact-header">
        <div className="cloud-artifact-tabs" role="tablist">
          {filesArt && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "files"}
              className={`cloud-tab${tab === "files" ? " active" : ""}`}
              onClick={() => setTab("files")}
            >
              <Code2 size={13} />
              <span>Files ({filesArt.totalFiles})</span>
            </button>
          )}
          {previewArt && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "preview"}
              className={`cloud-tab${tab === "preview" ? " active" : ""}`}
              onClick={() => setTab("preview")}
            >
              <Eye size={13} />
              <span>Preview</span>
            </button>
          )}
          {terminalArt && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "terminal"}
              className={`cloud-tab${tab === "terminal" ? " active" : ""}`}
              onClick={() => setTab("terminal")}
            >
              <Terminal size={13} />
              <span>Logs ({terminalArt.entries.length})</span>
            </button>
          )}
          {buildArt && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "build"}
              className={`cloud-tab${tab === "build" ? " active" : ""}`}
              onClick={() => setTab("build")}
            >
              <Hammer size={13} />
              <span>Build</span>
            </button>
          )}
          {testsArt && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "tests"}
              className={`cloud-tab${tab === "tests" ? " active" : ""}`}
              onClick={() => setTab("tests")}
            >
              <FlaskConical size={13} />
              <span>Tests</span>
            </button>
          )}
        </div>

        <div className="cloud-artifact-actions">
          {previewArt && (
            <span className="cloud-status-pill st-stopped">Archived</span>
          )}
          {filesArt && (
            <button
              type="button"
              className="iconbtn"
              title="Download project archive"
              aria-label="Download project archive"
              onClick={handleDownload}
            >
              <Download size={13} />
            </button>
          )}
          {onOpenIde && projectId && (
            <button
              type="button"
              className="pill"
              title="Open this project in Orivelo IDE"
              aria-label="Open in IDE"
              onClick={() =>
                onOpenIde(
                  projectId,
                  tab === "files" && activeFileObj ? activeFileObj.path : undefined,
                )
              }
            >
              <Code2 size={12} />
              <span>Open in IDE</span>
            </button>
          )}
        </div>
      </div>

      <div className="cloud-artifact-body">
        {tab === "preview" && previewArt && (
          <div className="cloud-preview-empty">
            <p className="cloud-preview-empty-title">
              Cloud preview disabled
            </p>
            <p className="cloud-preview-empty-sub">
              Remote cloud execution has been removed from this workspace. Open the
              saved files in Orivelo IDE or download the archive to inspect and run locally.
            </p>
          </div>
        )}

        {tab === "files" && filesArt && (
          <div className="cloud-files-view">
            <ul className="cloud-file-list">
              {filesArt.files.map((f) => (
                <li key={f.path}>
                  <button
                    type="button"
                    className={`cloud-file-item${activeFileObj?.path === f.path ? " active" : ""}`}
                    onClick={() => setSelectedFile(f.path)}
                  >
                    <FileText size={12} aria-hidden="true" />
                    <span>{f.path}</span>
                  </button>
                </li>
              ))}
            </ul>
            <pre className="cloud-file-code">
              <code>{activeFileObj?.content ?? ""}</code>
            </pre>
          </div>
        )}

        {tab === "terminal" && terminalArt && (
          <div className="cloud-logs-body">
            {terminalArt.entries.map((entry) => (
              <div key={entry.id} className="cloud-log-entry">
                <div className="cloud-log-cmd">
                  <span>$ {entry.command}</span>
                  <span
                    className={`cloud-exit ${entry.exitCode === 0 ? "ok" : "err"}`}
                  >
                    exit {entry.exitCode ?? "?"}
                  </span>
                </div>
                {entry.stdout && <pre className="cloud-log-out">{entry.stdout}</pre>}
                {entry.stderr && <pre className="cloud-log-err">{entry.stderr}</pre>}
              </div>
            ))}
          </div>
        )}

        {tab === "build" && buildArt && (
          <div className="cloud-report-view">
            <div className="cloud-log-cmd">
              <span>$ {buildArt.report.command}</span>
              <span className={`cloud-exit ${buildArt.report.success ? "ok" : "err"}`}>
                {buildArt.report.success ? "passed" : `failed (${buildArt.report.exitCode ?? "?"})`}
              </span>
            </div>
            {buildArt.report.stdout && <pre className="cloud-log-out">{buildArt.report.stdout}</pre>}
            {buildArt.report.stderr && <pre className="cloud-log-err">{buildArt.report.stderr}</pre>}
          </div>
        )}

        {tab === "tests" && testsArt && (
          <div className="cloud-report-view">
            <div className="cloud-log-cmd">
              <span>$ {testsArt.report.command}</span>
              <span className={`cloud-exit ${testsArt.report.success ? "ok" : "err"}`}>
                {testsArt.report.success ? "passed" : `failed (${testsArt.report.exitCode ?? "?"})`}
              </span>
            </div>
            {testsArt.report.stdout && <pre className="cloud-log-out">{testsArt.report.stdout}</pre>}
            {testsArt.report.stderr && <pre className="cloud-log-err">{testsArt.report.stderr}</pre>}
          </div>
        )}
      </div>
    </div>
  );
}
