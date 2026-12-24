"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Check,
  ChevronRight,
  Circle,
  Code2,
  Eye,
  FileCode2,
  FileText,
  FolderOpen,
  GitCommitHorizontal,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Terminal,
} from "lucide-react";

const MODELS = [
  { id: "auto", label: "Auto (Free)", meta: "Routes by task complexity" },
  { id: "reason", label: "Reasoning (Free)", meta: "Deep analysis & planning" },
  { id: "code", label: "Coding (Free)", meta: "Architecture & diffs" },
];

const STREAM_REPLY =
  "QuickJS runs synchronously inside an isolated browser WebAssembly worker — zero server cost, instant startup, and strict memory limits. Remote containers add shell access and package installs, which remain explicitly disabled until an approved sandbox is configured.";

const AGENT_STEPS = [
  {
    id: "understand",
    index: "01",
    label: "Understand",
    title: "Interpret user objective & boundaries",
    detail: "Scoping prompt into a read-only planning & safe refactor workflow. No remote shell invoked.",
    badge: "Intent locked",
    output: [
      "goal: Refine landing navigation contrast & mobile drawer",
      "constraints: preserve auth, studio, and existing routes",
      "mode: safe multi-file inspection",
    ],
  },
  {
    id: "analyze",
    index: "02",
    label: "Analyze files",
    title: "Map dependencies with CodeGraph context",
    detail: "Ranked 4 relevant modules inside the bounded byte budget before proposing any edit.",
    badge: "4 files indexed",
    output: [
      "src/components/landing-header.tsx   (rank 0.94)",
      "src/app/landing.css                 (rank 0.89)",
      "src/app/page.tsx                    (rank 0.72)",
      "tests/browser.mjs                   (rank 0.61)",
    ],
  },
  {
    id: "tools",
    index: "03",
    label: "Select tools",
    title: "Activate only the required internal capabilities",
    detail: "Zero unnecessary agents launched. Static checks, diff engine, and checkpoint tools prepared.",
    badge: "2 tools selected",
    output: [
      "activate: context_engine (read-only)",
      "activate: studio_checkpoint (rollback guard)",
      "skip:     remote_shell (unavailable in preview)",
    ],
  },
  {
    id: "edit",
    index: "04",
    label: "Edit code",
    title: "Apply targeted, reviewable patch with checkpoint",
    detail: "Creates safety snapshot prior to modifying hairline border states and Escape-key dismissal.",
    badge: "Checkpoint saved",
    output: [
      "-  border-bottom: 1px solid var(--color-rule);",
      "+  border-bottom: 1px solid rgba(255,255,255,0.12);",
      "+  onKeyDown: close drawer on Escape",
    ],
  },
  {
    id: "validate",
    index: "05",
    label: "Validate",
    title: "Verify syntax, layout overflow, and contracts",
    detail: "Runs static Cortex checks and local QuickJS assertions where applicable. Results reported honestly.",
    badge: "Checks passed",
    output: [
      "✓ syntax & JSON diagnostics: 0 errors",
      "✓ keyboard Escape & ARIA expanded: valid",
      "✓ viewport check (360 / 390 / 768 / 1440): 0px overflow",
    ],
  },
];

const STUDIO_FILES: Record<
  string,
  { path: string; lang: string; lines: string[]; previewTitle: string }
> = {
  "src/app.js": {
    path: "src/app.js",
    lang: "JavaScript · QuickJS",
    previewTitle: "Runtime telemetry",
    lines: [
      `export function evaluateStatus(ok, latencyMs) {`,
      `  const state = ok ? "operational" : "degraded";`,
      `  return { state, latency: \`\${latencyMs}ms\`, mode: "local" };`,
      `}`,
      ``,
      `const result = evaluateStatus(true, 14);`,
      `console.log(JSON.stringify(result, null, 2));`,
    ],
  },
  "index.html": {
    path: "index.html",
    lang: "HTML · Sandboxed",
    previewTitle: "Document preview",
    lines: [
      `<main class="canvas">`,
      `  <header class="masthead">`,
      `    <span class="index">ORIVELO / 01</span>`,
      `    <h1>Intelligence Without Boundaries.</h1>`,
      `  </header>`,
      `  <p class="lead">Local QuickJS execution · Sandboxed preview.</p>`,
      `</main>`,
    ],
  },
  "src/styles.css": {
    path: "src/styles.css",
    lang: "CSS · Tokens",
    previewTitle: "Monochrome scale",
    lines: [
      `:root {`,
      `  --surface: #050506;`,
      `  --ink: #f5f5f3;`,
      `  --rule: rgba(255, 255, 255, 0.12);`,
      `}`,
      `.canvas {`,
      `  background: var(--surface); color: var(--ink);`,
      `}`,
    ],
  },
};

function AssistantDemo() {
  const [modelId, setModelId] = useState("auto");
  const [contextOn, setContextOn] = useState(true);
  const [showCitations, setShowCitations] = useState(true);
  const [streamLen, setStreamLen] = useState(STREAM_REPLY.length);
  const [streaming, setStreaming] = useState(false);

  const replayStream = () => {
    setStreamLen(0);
    setStreaming(true);
  };

  useEffect(() => {
    if (!streaming) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const id = requestAnimationFrame(() => {
        setStreamLen(STREAM_REPLY.length);
        setStreaming(false);
      });
      return () => cancelAnimationFrame(id);
    }
    const timer = window.setInterval(() => {
      setStreamLen((prev) => {
        const next = prev + 6;
        if (next >= STREAM_REPLY.length) {
          window.clearInterval(timer);
          setStreaming(false);
          return STREAM_REPLY.length;
        }
        return next;
      });
    }, 22);
    return () => window.clearInterval(timer);
  }, [streaming]);

  const activeModel = MODELS.find((m) => m.id === modelId) ?? MODELS[0];

  return (
    <div className="orv-showcase-row">
      <motion.div
        className="orv-showcase-copy"
        initial={{ opacity: 0, x: -24 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="orv-chapter-meta">
          <span className="orv-index">01</span>
          <span>ORIVELO ASSISTANT</span>
          <span className="orv-sim-tag">Simulated demonstration</span>
        </div>
        <h3>Reason clearly. Stream without noise.</h3>
        <p>
          An uncluttered conversation workspace built for deep research, structured synthesis, and
          automatic model selection across OpenRouter&apos;s verified free-only catalog.
        </p>
        <ul className="orv-detail-list">
          <li>Real-time SSE streaming with instant cancellation</li>
          <li>Optional context scoping across thread history &amp; attachments</li>
          <li>Transparent source citations and model routing labels</li>
        </ul>
      </motion.div>

      <motion.div
        className="orv-showcase-stage"
        initial={{ opacity: 0, y: 28, scale: 0.97 }}
        whileInView={{ opacity: 1, y: 0, scale: 1 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="orv-window">
          <div className="orv-window-bar">
            <span className="orv-window-path">orivelo / assistant</span>
            <div className="orv-window-controls">
              <button
                type="button"
                className={`orv-chip ${contextOn ? "is-active" : ""}`}
                onClick={() => setContextOn((v) => !v)}
              >
                <Layers size={11} aria-hidden="true" />
                Context {contextOn ? "on" : "off"}
              </button>
              <button
                type="button"
                className="orv-chip"
                onClick={replayStream}
                aria-label="Replay streaming demonstration"
              >
                <RotateCcw size={11} aria-hidden="true" />
                Replay
              </button>
            </div>
          </div>

          <div className="orv-chat-body">
            <div className="orv-msg-user">
              Compare local QuickJS execution against remote containers for rapid frontend
              prototyping.
            </div>

            <div className="orv-msg-ai">
              <div className="orv-msg-head">
                <Sparkles size={13} aria-hidden="true" />
                <strong>Orivelo</strong>
                <span className="orv-muted-mono">{activeModel.label}</span>
              </div>
              <p className="orv-stream-text">
                {STREAM_REPLY.slice(0, streamLen)}
                {streaming && <span className="orv-caret" aria-hidden="true" />}
              </p>

              <div className="orv-cite-row">
                <button
                  type="button"
                  className="orv-text-toggle"
                  onClick={() => setShowCitations((v) => !v)}
                >
                  <Search size={11} aria-hidden="true" />
                  {showCitations ? "Hide research notes" : "Show research notes"}
                </button>
                {showCitations && (
                  <div className="orv-cite-list">
                    <span>[1] quickjs-emscripten-core · WASM worker</span>
                    <span>[2] Orivelo Execution Matrix · Browser-local policy</span>
                  </div>
                )}
              </div>
            </div>

            <div className="orv-model-bar" role="group" aria-label="Select model">
              {MODELS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`orv-model-opt ${modelId === m.id ? "is-active" : ""}`}
                  onClick={() => setModelId(m.id)}
                >
                  <span>{m.label}</span>
                  <small>{m.meta}</small>
                </button>
              ))}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function AgentDemo() {
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const id = requestAnimationFrame(() => setPlaying(false));
      return () => cancelAnimationFrame(id);
    }
    const timer = window.setInterval(() => {
      setStepIdx((prev) => (prev + 1) % AGENT_STEPS.length);
    }, 2400);
    return () => window.clearInterval(timer);
  }, [playing]);

  const active = AGENT_STEPS[stepIdx];

  return (
    <div className="orv-showcase-row is-reversed">
      <motion.div
        className="orv-showcase-copy"
        initial={{ opacity: 0, x: 24 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="orv-chapter-meta">
          <span className="orv-index">02</span>
          <span>ORIVELO AGENT</span>
          <span className="orv-sim-tag">Simulated demonstration</span>
        </div>
        <h3>Structured execution, step by step.</h3>
        <p>
          Move from objective to verified change with explicit guardrails: project inspection,
          selective internal tool activation, safety checkpoints, and honest validation reporting.
        </p>
        <ul className="orv-detail-list">
          <li>Dependency-aware context ranking before edits</li>
          <li>Safety checkpoints and line-level diff inspection</li>
          <li>Clear separation between static checks and runtime execution</li>
        </ul>
      </motion.div>

      <motion.div
        className="orv-showcase-stage"
        initial={{ opacity: 0, y: 32, scale: 0.965 }}
        whileInView={{ opacity: 1, y: 0, scale: 1 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="orv-window">
          <div className="orv-window-bar">
            <span className="orv-window-path">orivelo / agent / workflow</span>
            <button
              type="button"
              className="orv-chip"
              onClick={() => setPlaying((v) => !v)}
              aria-label={playing ? "Pause workflow demonstration" : "Play workflow demonstration"}
            >
              {playing ? <Pause size={11} aria-hidden="true" /> : <Play size={11} aria-hidden="true" />}
              {playing ? "Pause" : "Auto-step"}
            </button>
          </div>

          <div className="orv-agent-grid">
            <div className="orv-agent-steps" role="tablist" aria-label="Agent workflow stages">
              {AGENT_STEPS.map((step, i) => {
                const done = i < stepIdx;
                const current = i === stepIdx;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={current}
                    className={`orv-agent-step ${current ? "is-active" : ""} ${done ? "is-done" : ""}`}
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx(i);
                    }}
                  >
                    <span className="orv-step-icon" aria-hidden="true">
                      {done ? (
                        <Check size={12} />
                      ) : current ? (
                        <ChevronRight size={13} />
                      ) : (
                        <Circle size={8} />
                      )}
                    </span>
                    <span className="orv-step-num">{step.index}</span>
                    <span className="orv-step-name">{step.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="orv-agent-detail" role="tabpanel">
              <div className="orv-agent-detail-head">
                <span className="orv-badge-mono">{active.badge}</span>
                <span className="orv-muted-mono">Stage {active.index} / 05</span>
              </div>
              <h4>{active.title}</h4>
              <p>{active.detail}</p>
              <pre className="orv-agent-log">
                <code>{active.output.join("\n")}</code>
              </pre>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function StudioDemo() {
  const [activeFile, setActiveFile] = useState<keyof typeof STUDIO_FILES>("src/app.js");
  const [previewMode, setPreviewMode] = useState<"desktop" | "mobile">("desktop");
  const file = STUDIO_FILES[activeFile];

  return (
    <div className="orv-showcase-row">
      <motion.div
        className="orv-showcase-copy"
        initial={{ opacity: 0, x: -24 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="orv-chapter-meta">
          <span className="orv-index">03</span>
          <span>ORIVELO CODE STUDIO</span>
          <span className="orv-sim-tag">Interactive representation</span>
        </div>
        <h3>Write, inspect, and preview in one instrument.</h3>
        <p>
          Powered by CodeMirror 6 in the browser with multi-file tabs, ZIP import/export,
          checkpoints, diffs, sandboxed HTML/CSS preview, and local QuickJS execution.
        </p>
        <ul className="orv-detail-list">
          <li>Browser-local by default — your code stays yours</li>
          <li>Isolated QuickJS WebAssembly worker for sync JavaScript</li>
          <li>Honest capability labels: no remote shell or npm claimed</li>
        </ul>
      </motion.div>

      <motion.div
        className="orv-showcase-stage"
        initial={{ opacity: 0, y: 30, scale: 0.965 }}
        whileInView={{ opacity: 1, y: 0, scale: 1 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="orv-window orv-studio-window">
          <div className="orv-window-bar">
            <span className="orv-window-path">
              <Code2 size={12} aria-hidden="true" />
              orivelo / studio / {file.path}
            </span>
            <div className="orv-window-controls">
              <span className="orv-muted-mono">
                <GitCommitHorizontal size={11} aria-hidden="true" /> checkpoint 2
              </span>
              <button
                type="button"
                className="orv-chip"
                onClick={() => setPreviewMode((m) => (m === "desktop" ? "mobile" : "desktop"))}
              >
                <Eye size={11} aria-hidden="true" />
                {previewMode === "desktop" ? "Desktop" : "Mobile"}
              </button>
            </div>
          </div>

          <div className="orv-studio-body">
            <aside className="orv-studio-tree" aria-label="Explorer">
              <div className="orv-tree-label">
                <FolderOpen size={12} aria-hidden="true" />
                <span>workspace</span>
              </div>
              {Object.keys(STUDIO_FILES).map((key) => {
                const selected = key === activeFile;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`orv-tree-item ${selected ? "is-active" : ""}`}
                    onClick={() => setActiveFile(key as keyof typeof STUDIO_FILES)}
                  >
                    {key.endsWith(".js") ? (
                      <FileCode2 size={12} aria-hidden="true" />
                    ) : (
                      <FileText size={12} aria-hidden="true" />
                    )}
                    <span>{key}</span>
                  </button>
                );
              })}
            </aside>

            <div className="orv-studio-editor">
              <div className="orv-editor-meta">{file.lang}</div>
              <pre className="orv-code-view">
                <code>
                  {file.lines.map((line, i) => (
                    <span className="orv-code-line" key={i}>
                      <span className="orv-line-num">{String(i + 1).padStart(2, "0")}</span>
                      <span>{line || " "}</span>
                    </span>
                  ))}
                </code>
              </pre>
            </div>

            <div className={`orv-studio-preview ${previewMode === "mobile" ? "is-mobile" : ""}`}>
              <div className="orv-preview-label">Preview · {file.previewTitle}</div>
              <div className="orv-preview-surface">
                <span className="orv-preview-eyebrow">ORIVELO / 01</span>
                <strong>Intelligence Without Boundaries.</strong>
                <p>
                  {activeFile === "src/app.js"
                    ? `{ "state": "operational", "latency": "14ms", "mode": "local" }`
                    : activeFile === "src/styles.css"
                      ? "Obsidian #050506 · Crisp #F5F5F3 · Hairline 12%"
                      : "Sandboxed HTML/CSS rendering active."}
                </p>
              </div>
            </div>
          </div>

          <div className="orv-studio-status">
            <span>
              <Terminal size={11} aria-hidden="true" />
              QuickJS local ready
            </span>
            <span>0 syntax errors</span>
            <span className="orv-status-right">Remote shell offline</span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

export function ProductShowcase() {
  return (
    <section className="orv-products" id="products" aria-labelledby="products-heading">
      <div className="orv-container">
        <div className="orv-section-intro">
          <span className="orv-eyebrow">PRODUCT SUITE</span>
          <h2 id="products-heading">
            Three instruments.
            <br />
            One unified surface.
          </h2>
          <p>
            No fragmented dashboards or cluttered toolbars. Switch fluidly between conversation,
            structured execution, and browser-local development.
          </p>
        </div>

        <div className="orv-showcase-stack">
          <AssistantDemo />
          <AgentDemo />
          <StudioDemo />
        </div>
      </div>
    </section>
  );
}
