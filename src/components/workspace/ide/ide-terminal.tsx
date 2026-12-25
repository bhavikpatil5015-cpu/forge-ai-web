"use client";

import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  daytonaIdeRuntimeAdapter,
  type IdeRuntimeSnapshot,
} from "@/lib/ide/runtime-adapter";
import { TaskPanel } from "../studio-task";
import type { DevProject, ProjectFile } from "@/lib/dev-workspace";
import type { projectMemory } from "@/lib/project-memory";

export interface TerminalSession {
  id: string;
  label: string;
  kind: "bash" | "quickjs";
}

export default function IdeTerminal({
  userId,
  project,
  activeFile,
  memory,
  session,
  clearNonce,
  cancelNonce,
  onUpdateProject,
  onRuntimeChange,
}: {
  userId: string;
  project: DevProject;
  activeFile: ProjectFile | null;
  memory: ReturnType<typeof projectMemory>;
  session: TerminalSession;
  clearNonce: number;
  cancelNonce: number;
  onUpdateProject: (next: DevProject) => boolean;
  onRuntimeChange?: (snapshot: IdeRuntimeSnapshot) => void;
}) {
  const [runtime, setRuntime] = useState<IdeRuntimeSnapshot | null>(null);
  const [cmdInput, setCmdInput] = useState("");
  const [running, setRunning] = useState(false);
  const [activePid, setActivePid] = useState<number | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const onRuntimeChangeRef = useRef(onRuntimeChange);
  useEffect(() => {
    onRuntimeChangeRef.current = onRuntimeChange;
  }, [onRuntimeChange]);

  // Probe live Daytona runtime status (honest fallback if DAYTONA_API_KEY is unset).
  useEffect(() => {
    let active = true;
    void daytonaIdeRuntimeAdapter.getStatus(userId, project.id).then((snap) => {
      if (!active) return;
      setRuntime(snap);
      onRuntimeChangeRef.current?.(snap);
    });
    return () => {
      active = false;
    };
  }, [userId, project.id]);

  // Clear action triggered by bottom panel header toolbar.
  useEffect(() => {
    if (clearNonce > 0) termRef.current?.clear();
  }, [clearNonce]);

  // Cancel active process triggered by bottom panel header toolbar.
  useEffect(() => {
    if (cancelNonce > 0 && activePid) {
      void daytonaIdeRuntimeAdapter.cancel(userId, project.id, activePid).then((ok) => {
        termRef.current?.writeln(
          ok
            ? `\x1b[33m[terminated]\x1b[0m Signal sent to PID ${activePid}.`
            : `\x1b[31m[error]\x1b[0m Could not terminate PID ${activePid}.`,
        );
      });
    }
  }, [cancelNonce, activePid, userId, project.id]);

  // Initialize xterm.js terminal for real shell sessions.
  useEffect(() => {
    if (session.kind !== "bash" || !termContainerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 11,
      lineHeight: 1.35,
      fontFamily: "var(--font-mono), ui-monospace, SFMono-Regular, Menlo, monospace",
      theme: {
        background: "#010409",
        foreground: "#e6edf3",
        cursor: "#e6edf3",
        selectionBackground: "#1f6feb44",
        black: "#0d1117",
        white: "#e6edf3",
        brightBlack: "#8b949e",
        brightWhite: "#ffffff",
        red: "#ff7b72",
        green: "#3fb950",
        yellow: "#e3b341",
        blue: "#58a6ff",
        magenta: "#d2a8ff",
        cyan: "#79c0ff",
      },
      scrollback: 2000,
      convertEol: true,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(termContainerRef.current);
    try {
      fit.fit();
    } catch {
      // Transient zero-height container
    }

    term.writeln(`\x1b[33m●\x1b[0m Orivelo IDE (${session.label}) · ${project.name}`);
    term.writeln(
      "\x1b[90m  Daytona Linux cloud runtime (starts automatically on demand). Local scripts: quickjs tab.\x1b[0m",
    );
    term.writeln(
      "\x1b[90m  Command Palette: Ctrl + Shift + P or F1.\x1b[0m\r\n",
    );

    termRef.current = term;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && termContainerRef.current) {
      ro = new ResizeObserver(() => {
        try {
          fit.fit();
        } catch {
          // Ignore resize error
        }
      });
      ro.observe(termContainerRef.current);
    }

    return () => {
      ro?.disconnect();
      term.dispose();
      termRef.current = null;
    };
  }, [session.id, session.kind, session.label, project.id, project.name]);

  // Write honest runtime status to terminal when updated.
  useEffect(() => {
    const term = termRef.current;
    if (!term || !runtime) return;
    if (runtime.status === "connected") {
      term.writeln(`\x1b[32m${runtime.label}\x1b[0m — ${runtime.detail}`);
    } else if (runtime.status === "unconfigured") {
      term.writeln(`\x1b[33m${runtime.label}\x1b[0m — ${runtime.detail}`);
    } else {
      term.writeln(`\x1b[90m${runtime.label}\x1b[0m — ${runtime.detail}`);
    }
  }, [runtime]);

  async function runCommand() {
    const cmd = cmdInput.trim();
    if (!cmd || running) return;
    const term = termRef.current;

    if (!runtime || runtime.status !== "connected") {
      term?.writeln(
        `\x1b[31m[runtime unavailable]\x1b[0m "${cmd}" not executed: ${runtime?.label ?? "disconnected"}.`,
      );
      return;
    }

    setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 50));
    setHistoryIdx(-1);
    setCmdInput("");
    setRunning(true);
    term?.writeln(`\r\n\x1b[32morivelo\x1b[0m \x1b[34m${project.name}\x1b[0m $ ${cmd}`);

    try {
      const result = await daytonaIdeRuntimeAdapter.execute(userId, project.id, cmd);
      if (!result.ok || !result.output) {
        term?.writeln(`\x1b[31m[error]\x1b[0m ${result.error ?? "Execution failed."}`);
        return;
      }
      if (result.output.pid) setActivePid(result.output.pid);
      if (result.output.stdout) {
        term?.write(result.output.stdout.replace(/\n/g, "\r\n") + "\r\n");
      }
      if (result.output.stderr) {
        term?.write(`\x1b[31m${result.output.stderr.replace(/\n/g, "\r\n")}\x1b[0m\r\n`);
      }
      if (result.output.exitCode !== 0 && result.output.exitCode !== null) {
        term?.writeln(`\x1b[31m[exit ${result.output.exitCode} · ${result.output.durationMs}ms]\x1b[0m`);
      }
    } catch (err) {
      term?.writeln(`\x1b[31m[error]\x1b[0m ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunning(false);
      setActivePid(null);
    }
  }

  if (session.kind === "quickjs") {
    return (
      <div className="ide-quickjs-pane">
        <TaskPanel
          memory={memory}
          user={userId}
          project={project}
          file={activeFile}
          update={onUpdateProject}
        />
      </div>
    );
  }

  const isConnected = runtime?.status === "connected";

  return (
    <div className="ide-xterm-shell">
      <div className="ide-xterm-view" ref={termContainerRef} />
      <div className="ide-xterm-cmdbar">
        <span className="ide-cmd-prompt">
          <span style={{ color: isConnected ? "#3fb950" : "#8b949e" }}>➜</span>{" "}
          <span style={{ color: "#58a6ff" }}>/workspace</span> $
        </span>
        <input
          className="ide-cmd-input"
          aria-label="Terminal command"
          placeholder={
            isConnected
              ? "Run shell command…"
              : `${runtime?.label ?? "Runtime disconnected"}`
          }
          value={cmdInput}
          disabled={running}
          onChange={(e) => setCmdInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void runCommand();
            } else if (e.key === "ArrowUp" && history.length > 0) {
              e.preventDefault();
              const nextIdx = Math.min(historyIdx + 1, history.length - 1);
              setHistoryIdx(nextIdx);
              setCmdInput(history[nextIdx] ?? "");
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              const nextIdx = historyIdx - 1;
              setHistoryIdx(nextIdx);
              setCmdInput(nextIdx >= 0 ? (history[nextIdx] ?? "") : "");
            }
          }}
        />
      </div>
    </div>
  );
}
