import { useState, useEffect, useMemo } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCw,
  Smartphone,
  Tablet,
  Terminal,
} from "lucide-react";
import { inspectPreview as preview, runLocal } from "@/lib/tools";
import { RuntimeManager } from "@/lib/runtime-manager";
import type { ProjectFile } from "@/lib/dev-workspace";

const viewports = [
  { width: 1280, label: "Desktop", icon: Monitor },
  { width: 768, label: "Tablet", icon: Tablet },
  { width: 375, label: "Mobile", icon: Smartphone },
] as const;

export default function SitePreview({ files }: { files: ProjectFile[] }) {
  const [width, size] = useState(1280),
    [version, reload] = useState(0),
    [changes, setChanges] = useState({}),
    [status, set] = useState("Loading…"),
    [output, log] = useState(""),
    [expanded, setExpanded] = useState(false),
    [copied, setCopied] = useState(false);

  const plan = useMemo(() => {
    try {
      return preview(files, changes);
    } catch (e) {
      return String(e);
    }
  }, [files, changes]);

  useEffect(() => {
    const manager = new RuntimeManager();
    let mounted = true;
    async function run() {
      try {
        const p = preview(files);
        if (!p.hasJS) return;
        const r = await runLocal(manager,
          { path: "preview.js", content: p.code, updatedAt: 0 },
          p.stdin,
        );
        if (!mounted) return;
        const lines = r.stdout.split("\n");
        log(
          lines.filter((l) => !l.startsWith("@DOM:")).join("\n") +
            r.stderr +
            "QuickJS exit " +
            r.exitCode +
            (r.truncated ? " · truncated" : ""),
        );
        const dom = lines.find((l) => l.startsWith("@DOM:"));
        if (dom) {
          const values = JSON.parse(dom.slice(5));
          if (values && typeof values === "object") setChanges(values);
        }
      } catch (e) {
        if (mounted) log(String(e));
      }
    }
    void run();
    return () => {
      mounted = false;
      manager.cancel();
    };
  }, [files, version]);

  async function copyConsole() {
    if (!output) return;
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }

  if (typeof plan === "string") {
    return (
      <div className="studio-pane">
        <div role="alert" className="task-error-bar">
          <AlertTriangle size={14} />
          <span>{plan}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`studio-pane preview-panel ${expanded ? "is-fullscreen" : ""}`}>
      <div className="preview-toolbar">
        <div className="preview-toolbar-group" role="group" aria-label="Preview viewport">
          {viewports.map(({ width: w, label, icon: Icon }) => (
            <button
              type="button"
              className={`studio-tool-btn ${width === w ? "active" : ""}`}
              key={w}
              aria-pressed={width === w}
              onClick={() => size(w)}
            >
              <Icon size={12} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="preview-toolbar-group">
          <span
            className={`pill ${status === "Loaded" ? "pill-success" : status === "Load failed" ? "pill-danger" : ""}`}
          >
            {status} · {width}px
          </span>
          <button
            type="button"
            className="studio-tool-btn"
            onClick={() => {
              set("Loading…");
              setChanges({});
              log("");
              reload(version + 1);
            }}
            title="Restart and reload preview"
          >
            <RotateCw size={12} />
            <span>Restart / reload</span>
          </button>
          <button
            type="button"
            className="studio-tool-btn"
            aria-label={expanded ? "Exit fullscreen preview" : "Fullscreen preview"}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        </div>
      </div>

      <p className="muted" style={{ margin: "6px 0 8px", fontSize: 12 }}>
        Sandboxed iframe · CSS + synchronous JS (<code>getElementById</code>{" "}
        <code>textContent</code> only) · external navigation blocked.
      </p>

      {plan.missing.length > 0 && (
        <div className="task-warn-bar" role="status">
          <AlertTriangle size={13} />
          <span>Missing or blocked resources · {plan.missing.join(", ")}</span>
        </div>
      )}

      <div className="preview-canvas">
        <iframe
          title="Project preview"
          key={version}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={plan.html}
          onLoad={() => set("Loaded")}
          onError={() => set("Load failed")}
          className="preview-iframe"
          style={{ width, maxWidth: "100%" }}
        />
      </div>

      {output && (
        <details className="preview-console" open>
          <summary className="task-event-summary">
            <span className="task-event-label">
              <Terminal size={12} />
              <span>Preview console</span>
            </span>
            <button
              type="button"
              className="iconbtn task-copy-btn"
              aria-label="Copy console output"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                void copyConsole();
              }}
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </summary>
          <pre className="task-output-pre">{output}</pre>
        </details>
      )}
    </div>
  );
}
