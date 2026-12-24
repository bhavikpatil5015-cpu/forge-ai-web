import { useState, useEffect, useMemo, useRef } from "react";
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
import { transform } from "sucrase";
import { buildLivePreview } from "@/lib/preview";
import type { ProjectFile } from "@/lib/dev-workspace";

const viewports = [
  { width: 1280, label: "Desktop", icon: Monitor },
  { width: 768, label: "Tablet", icon: Tablet },
  { width: 375, label: "Mobile", icon: Smartphone },
] as const;

function transpilePreviewScript(code: string, path: string): string {
  const isTsx = /\.(?:tsx)$/i.test(path);
  const isJsx = /\.(?:jsx)$/i.test(path);
  const isTs = /\.(?:ts)$/i.test(path);
  if (!isTs && !isTsx && !isJsx) return code;
  const transforms: Array<"typescript" | "jsx"> = [];
  if (isTs || isTsx) transforms.push("typescript");
  if (isJsx || isTsx) transforms.push("jsx");
  return transform(code, { transforms, filePath: path }).code;
}

export default function SitePreview({ files }: { files: ProjectFile[] }) {
  const [width, size] = useState(1280),
    [version, reload] = useState(0),
    [status, setStatus] = useState("Loading…"),
    [logs, setLogs] = useState<string[]>([]),
    [expanded, setExpanded] = useState(false),
    [copied, setCopied] = useState(false),
    [debouncedFiles, setDebouncedFiles] = useState(files);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Debounce rapid multi-file writes from Agent/editor to avoid thrashing iframe reloads.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedFiles(files);
    }, 120);
    return () => clearTimeout(timer);
  }, [files]);

  const plan = useMemo(() => {
    try {
      return buildLivePreview(debouncedFiles, {
        transpile: transpilePreviewScript,
        nonce: `orv_v${version}_${debouncedFiles.length}`,
      });
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [debouncedFiles, version]);

  const activeNonce = typeof plan === "string" ? null : plan.nonce;

  // Receive genuine console output and runtime exceptions from the sandboxed iframe.
  useEffect(() => {
    if (!activeNonce) return;
    const onMessage = (event: MessageEvent) => {
      if (
        iframeRef.current &&
        event.source !== iframeRef.current.contentWindow
      ) {
        return;
      }
      const data = event.data;
      if (
        !data ||
        typeof data !== "object" ||
        data.source !== "orivelo-preview" ||
        data.nonce !== activeNonce
      ) {
        return;
      }
      const level = String(data.level ?? "log").toUpperCase();
      const text = String(data.text ?? "").slice(0, 2000);
      setLogs((prev) => [...prev.slice(-99), `[${level}] ${text}`]);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeNonce]);

  const output = logs.join("\n");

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
              setStatus("Loading…");
              setLogs([]);
              reload((v) => v + 1);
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
        Isolated live preview (<code>sandbox=&quot;allow-scripts&quot;</code>, opaque origin) · HTML/CSS/JS/TS + local assets · network disabled.
      </p>

      {(plan.missing.length > 0 || plan.warnings.length > 0) && (
        <div className="task-warn-bar" role="status">
          <AlertTriangle size={13} />
          <span>
            {plan.missing.length > 0
              ? `Missing resources · ${plan.missing.join(", ")}`
              : plan.warnings.join(" · ")}
          </span>
        </div>
      )}

      <div className="preview-canvas">
        <iframe
          ref={iframeRef}
          title="Project preview"
          key={`${version}_${plan.nonce}`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={plan.html}
          onLoad={() => setStatus("Loaded")}
          onError={() => setStatus("Load failed")}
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
