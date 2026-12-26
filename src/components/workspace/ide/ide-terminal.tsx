"use client";

import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  daytonaIdeRuntimeAdapter,
  mapLinuxSnapshotToIdeSnapshot,
  type IdeRuntimeSnapshot,
} from "@/lib/ide/runtime-adapter";
import { getOrCreateLinuxRuntime } from "@/lib/linux-engine/runtime";
import { requiresExecutionConfirmation } from "@/lib/linux-engine/terminal";
import type { LinuxRuntimeSnapshot } from "@/lib/linux-engine/types";
import LinuxDriveBackup from "./linux-drive-backup";
import { TaskPanel } from "../studio-task";
import type { DevProject, ProjectFile } from "@/lib/dev-workspace";
import type { projectMemory } from "@/lib/project-memory";

export interface TerminalSession {
  id: string;
  label: string;
  kind: "bash" | "linux-wasm" | "quickjs";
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
  onImportLinuxFiles,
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
  onImportLinuxFiles: (expected: DevProject, files: ProjectFile[]) => boolean;
  onRuntimeChange?: (snapshot: IdeRuntimeSnapshot) => void;
}) {
  const [runtime, setRuntime] = useState<IdeRuntimeSnapshot | null>(null);
  const [linuxSnap, setLinuxSnap] = useState<LinuxRuntimeSnapshot | null>(null);
  const [cmdInput, setCmdInput] = useState("");
  const [running, setRunning] = useState(false);
  const [backupScope, setBackupScope] = useState("");
  const backupOpen = backupScope === JSON.stringify([userId,project.id]);
  const [activePid, setActivePid] = useState<number | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const onRuntimeChangeRef = useRef(onRuntimeChange);
  useEffect(() => {
    onRuntimeChangeRef.current = onRuntimeChange;
  }, [onRuntimeChange]);

  const isLocalLinux = session.kind === "linux-wasm";

  // Probe live Daytona runtime status for cloud bash sessions.
  useEffect(() => {
    if (session.kind !== "bash") return;
    let active = true;
    void daytonaIdeRuntimeAdapter.getStatus(userId, project.id).then((snap) => {
      if (!active) return;
      setRuntime(snap);
      onRuntimeChangeRef.current?.(snap);
    });
    return () => {
      active = false;
    };
  }, [session.kind, userId, project.id]);

  // Subscribe to singleton Orivelo Linux Engine ONLY when linux-wasm tab is active.
  useEffect(() => {
    if (!isLocalLinux) return;
    const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
    const apply = (snap: LinuxRuntimeSnapshot) => {
      setLinuxSnap(snap);
      const mapped = mapLinuxSnapshotToIdeSnapshot(snap);
      setRuntime(mapped);
      onRuntimeChangeRef.current?.(mapped);
    };
    apply(rt.getSnapshot());
    const unsubSnap = rt.subscribe(apply);
    const unsubOut = rt.onOutput((chunk) => {
      termRef.current?.write(chunk);
    });
    if (rt.getSnapshot().state === "uninitialized") {
      void rt.probeAssets();
    }
    return () => {
      unsubSnap();
      unsubOut();
    };
  }, [isLocalLinux, userId, project.id]);

  // Clear action triggered by bottom panel header toolbar.
  useEffect(() => {
    if (clearNonce > 0) termRef.current?.clear();
  }, [clearNonce]);

  // Cancel active process triggered by bottom panel header toolbar.
  useEffect(() => {
    if (cancelNonce <= 0) return;
    if (isLocalLinux) {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      const sent = rt.interrupt();
      termRef.current?.writeln(
        sent
          ? "\x1b[33m^C\x1b[0m [SIGINT sent to Orivelo Linux]"
          : "\x1b[90m[no active local Linux process]\x1b[0m",
      );
      return;
    }
    if (activePid) {
      void daytonaIdeRuntimeAdapter.cancel(userId, project.id, activePid).then((ok) => {
        termRef.current?.writeln(
          ok
            ? `\x1b[33m[terminated]\x1b[0m Signal sent to PID ${activePid}.`
            : `\x1b[31m[error]\x1b[0m Could not terminate PID ${activePid}.`,
        );
      });
    }
  }, [cancelNonce, activePid, isLocalLinux, userId, project.id]);

  // Initialize xterm.js terminal for real shell sessions.
  useEffect(() => {
    if (session.kind === "quickjs" || !termContainerRef.current) return;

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

    let dataDisposable: { dispose: () => void } | null = null;
    if (session.kind === "linux-wasm") {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      term.writeln(`\x1b[36m●\x1b[0m Orivelo Linux Engine (${session.label}) · ${project.name}`);
      term.writeln(
        "\x1b[90m  Browser-native v86 WebAssembly Linux (Web Worker isolated, OPFS/IDB persistence).\x1b[0m",
      );
      term.writeln(
        "\x1b[90m  Start loads local Linux. Command bar: alpine setup, alpine add bash, alpine run bash --version, alpine restore, alpine save. HTTPS downloads: alpine fetch <URL> [filename]. No native sockets.\x1b[0m\r\n",
      );
      dataDisposable = term.onData((data) => {
        if (data === "\x03") rt.interrupt();
        // The command bar owns framed executions and saves; avoid racing internal sync.
        else rt.sendInteractiveInput(data);
      });
    } else {
      term.writeln(`\x1b[33m●\x1b[0m Orivelo IDE (${session.label}) · ${project.name}`);
      term.writeln(
        "\x1b[90m  Daytona Linux cloud runtime (starts automatically on demand). Local scripts: quickjs tab.\x1b[0m",
      );
      term.writeln(
        "\x1b[90m  Command Palette: Ctrl + Shift + P or F1.\x1b[0m\r\n",
      );
    }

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
      dataDisposable?.dispose();
      ro?.disconnect();
      term.dispose();
      termRef.current = null;
    };
  }, [session.id, session.kind, session.label, userId, project.id, project.name]);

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

  async function startLocalLinux() {
    if (!isLocalLinux || running) return;
    setRunning(true);
    try {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      const res = await rt.start({
        projectFiles: project.files.map((f) => ({
          path: f.path,
          content: f.content,
          updatedAt: f.updatedAt,
        })),
      });
      if (!res.ok) {
        termRef.current?.writeln(`\x1b[31m[linux unavailable]\x1b[0m ${res.error ?? "Failed to boot."}`);
      }
    } finally {
      setRunning(false);
    }
  }

  async function stopLocalLinux() {
    if (!isLocalLinux) return;
    const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
    setRunning(true);
    try {
      await rt.stop();
      const snap = rt.getSnapshot();
      if (snap.error) termRef.current?.writeln(`[save] ${snap.error}`);
    } finally { setRunning(false); }
  }

  async function restartLocalLinux() {
    if (!isLocalLinux || running) return;
    setRunning(true);
    try {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      const res = await rt.restart();
      if (!res.ok) termRef.current?.writeln(`[restart] ${res.error}`);
    } finally {
      setRunning(false);
    }
  }

  async function syncProjectToLinux() {
    if (!isLocalLinux || running) return;
    setRunning(true);
    try {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      const res = await rt.syncFilesToGuest(
        project.files.map((f) => ({
          path: f.path,
          content: f.content,
          updatedAt: f.updatedAt,
        })),
      );
      termRef.current?.writeln(
        `\x1b[36m[sync]\x1b[0m Synced ${res.synced.length} file(s) to /workspace` +
          (res.skipped.length ? ` (${res.skipped.length} skipped)` : "") +
          ".",
      );
      if (!res.ok) termRef.current?.writeln(`[sync error] ${res.error}`);
    } finally { setRunning(false); }
  }

  async function pullLinuxToProject() {
    if (!isLocalLinux || running) return;
    setRunning(true);
    try {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      const result = await rt.pullWorkspace(project.files);
      if (result.conflicts.length) {
        termRef.current?.writeln(`[pull] Conflicting edits: ${result.conflicts.join(", ")}. No changes imported.`);
        return;
      }
      if (!onImportLinuxFiles(project, result.files)) {
        termRef.current?.writeln("[pull] IDE changed or has unsaved edits. Save/reconcile and retry.");
        return;
      }
      // Update the common ancestor using the same conflict-aware push,
      // so independently edited IDE files synchronize without losing data.
      const next = await rt.syncFilesToGuest(result.files);
      termRef.current?.writeln(next.ok ? "[pull] IDE and Linux synchronized." : `[pull] Imported; sync pending: ${next.error}`);
    } catch (err) {
      termRef.current?.writeln(`[pull] ${err instanceof Error ? err.message : String(err)}`);
    } finally { setRunning(false); }
  }

  async function runCommand() {
    const cmd = cmdInput.trim();
    if (!cmd || running) return;
    const term = termRef.current;

    if (isLocalLinux) {
      const rt = getOrCreateLinuxRuntime({ userId, projectId: project.id });
      const st = rt.getSnapshot().state;
      if (st !== "ready" && st !== "running") {
        term?.writeln(
          `\x1b[33m[linux not running]\x1b[0m "${cmd}" not executed. Click Start to boot Orivelo Linux.`,
        );
        return;
      }
      const needsConfirm = requiresExecutionConfirmation(cmd);
      const approved = needsConfirm
        ? typeof window !== "undefined" &&
          window.confirm(`Potentially destructive command:\n\n${cmd}\n\nExecute in Orivelo Linux?`)
        : true;
      if (needsConfirm && !approved) {
        term?.writeln("\x1b[33m[cancelled]\x1b[0m Destructive command declined by user.");
        return;
      }

      setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 50));
      setHistoryIdx(-1);
      setCmdInput("");
      setRunning(true);
      try {
        const result = await rt.exec(cmd, { approved });
        if (result.error) {
          term?.writeln(`\r\n\x1b[31m[error]\x1b[0m ${result.error}`);
        } else if (result.exitCode !== 0 && result.exitCode !== null) {
          term?.writeln(
            `\r\n\x1b[31m[exit ${result.exitCode} · ${result.durationMs}ms]\x1b[0m`,
          );
        }
      } finally {
        setRunning(false);
      }
      return;
    }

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
  const promptCwd = isLocalLinux ? (linuxSnap?.cwd ?? "/workspace") : "/workspace";

  return (
    <div className="ide-xterm-shell">
      {isLocalLinux && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "2px 8px",
            fontSize: 10.5,
            borderBottom: "1px solid var(--ide-border)",
            color: "#8b949e",
            flexWrap: "wrap",
          }}
        >
          <span style={{ color: isConnected ? "#3fb950" : "#e3b341" }}>
            ● {linuxSnap?.state ?? "uninitialized"}
          </span>
          {linuxSnap && (
            <span>
              {linuxSnap.metrics.allocatedMemoryMb}MB · {linuxSnap.storageBackend}
              {linuxSnap.metrics.bootTimeMs !== null
                ? ` · boot ${(linuxSnap.metrics.bootTimeMs / 1000).toFixed(1)}s`
                : ""}
            </span>
          )}
          <div style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
            {!isConnected && (linuxSnap?.state === "stopped" || linuxSnap?.state === "uninitialized" || !linuxSnap) && <button type="button" disabled={running || backupOpen} onClick={()=>setBackupScope(JSON.stringify([userId,project.id]))}>Backup</button>}
            {!isConnected ? (
              <button
                type="button"
                className="ide-tiny-icon"
                style={{ width: "auto", padding: "0 6px", fontSize: 10 }}
                disabled={running || backupOpen}
                onClick={() => void startLocalLinux()}
              >
                Start
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="ide-tiny-icon"
                  style={{ width: "auto", padding: "0 6px", fontSize: 10 }}
                  disabled={running}
                  onClick={() => void syncProjectToLinux()}
                >
                  Sync
                </button>
                <button type="button" className="ide-tiny-icon" style={{ width: "auto", padding: "0 6px", fontSize: 10 }} disabled={running} onClick={() => void pullLinuxToProject()}>
                  Pull
                </button>
                <button
                  type="button"
                  className="ide-tiny-icon"
                  style={{ width: "auto", padding: "0 6px", fontSize: 10 }}
                  disabled={running}
                  onClick={() => void restartLocalLinux()}
                >
                  Restart
                </button>
                <button
                  type="button"
                  className="ide-tiny-icon"
                  style={{ width: "auto", padding: "0 6px", fontSize: 10 }}
                  disabled={running}
                  onClick={() => void stopLocalLinux()}
                >
                  Stop
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {isLocalLinux && backupOpen && !isConnected && <LinuxDriveBackup key={backupScope} userId={userId} projectId={project.id} onClose={()=>setBackupScope("")}/>}
      <div className="ide-xterm-view" ref={termContainerRef} />
      <div className="ide-xterm-cmdbar">
        <span className="ide-cmd-prompt">
          <span style={{ color: isConnected ? "#3fb950" : "#8b949e" }}>➜</span>{" "}
          <span style={{ color: "#58a6ff" }}>{promptCwd}</span> $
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
