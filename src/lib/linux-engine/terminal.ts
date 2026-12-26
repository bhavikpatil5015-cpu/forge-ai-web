/**
 * Orivelo Linux Engine — Serial Terminal Multiplexer & Output Batching
 *
 * Features:
 * - Batches rapid serial output bytes/chunks to keep Android Chrome 60Hz+ smooth.
 * - Sentinel-framed command execution capturing real stdout, exit code ($?),
 *   and actual working directory (`pwd`).
 * - Hard output truncation ceiling (`LINUX_LIMITS.maxOutputBytes`) to prevent
 *   runaway commands from crashing the browser tab.
 * - Safe destructive-command check before execution.
 */

import { isDestructiveCommand } from "../ide/sync-bridge.ts";
import { LINUX_LIMITS } from "./types.ts";

export interface BatchedWriterOptions {
  flushIntervalMs?: number;
  maxBufferedBytes?: number;
  onFlush: (chunk: string) => void;
}

/**
 * Coalesces high-frequency terminal output into bounded batches so React and
 * xterm.js don't perform redundant layout/render passes per byte.
 */
export class TerminalOutputBatcher {
  private buffer = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly flushIntervalMs: number;
  private readonly maxBufferedBytes: number;
  private readonly onFlush: (chunk: string) => void;

  constructor(options: BatchedWriterOptions) {
    this.flushIntervalMs = options.flushIntervalMs ?? LINUX_LIMITS.terminalFlushIntervalMs;
    this.maxBufferedBytes = options.maxBufferedBytes ?? LINUX_LIMITS.terminalFlushBytes;
    this.onFlush = options.onFlush;
  }

  push(chunk: string): void {
    if (!chunk) return;
    this.buffer += chunk;
    if (this.buffer.length >= this.maxBufferedBytes) {
      this.flush();
      return;
    }
    if (this.timer === null) {
      this.timer = setTimeout(() => this.flush(), this.flushIntervalMs);
    }
  }

  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.buffer) return;
    const out = this.buffer;
    this.buffer = "";
    this.onFlush(out);
  }

  dispose(): void {
    this.flush();
  }
}

export interface FramedCommandTokens {
  startMarker: string;
  endMarker: string;
  wrappedCommand: string;
}

let commandSequence = 0;

/**
 * Wraps a shell command with unique deterministic start/end markers so the
 * host extracts real command output, exit code, and updated `pwd` from the
 * raw Linux serial TTY stream.
 */
export function frameShellCommand(command: string): FramedCommandTokens {
  commandSequence += 1;
  const nonce = `${Date.now().toString(36)}_${commandSequence}`;
  const startMarker = `__ORIVELO_START_${nonce}__`;
  const endMarker = `__ORIVELO_END_${nonce}__`;
  // Note: printf avoids echoing the literal marker inside the command line itself
  // when split across two adjacent string tokens.
  const startExpr = `'__ORIVELO_START_' '${nonce}__'`;
  const endExpr = `'__ORIVELO_END_' '${nonce}__'`;
  const wrappedCommand =
    `printf '\\n%s%s\\n' ${startExpr}; { ${command}\n }; __ov_rc=$?; printf '\\n%s%s:%d:%s\\n' ${endExpr} "$__ov_rc" "$(pwd)"; unset __ov_rc\n`;
  return { startMarker, endMarker, wrappedCommand };
}

export interface ParsedFrameResult {
  done: boolean;
  output: string;
  exitCode: number | null;
  cwd: string | null;
  truncated: boolean;
}

/**
 * Stateful parser consuming raw serial stream chunks for one framed command.
 */
export class CommandFrameParser {
  private readonly startMarker: string;
  private readonly endMarker: string;
  private readonly maxOutputBytes: number;
  private rawBuffer = "";
  private started = false;
  private emittedLength = 0;
  private truncated = false;

  constructor(
    tokens: Pick<FramedCommandTokens, "startMarker" | "endMarker">,
    maxOutputBytes = LINUX_LIMITS.maxOutputBytes,
  ) {
    this.startMarker = tokens.startMarker;
    this.endMarker = tokens.endMarker;
    this.maxOutputBytes = maxOutputBytes;
  }

  feed(chunk: string): { delta: string; finished: ParsedFrameResult | null } {
    this.rawBuffer += chunk;

    if (!this.started) {
      const startIdx = this.rawBuffer.indexOf(this.startMarker);
      if (startIdx < 0) {
        // Keep only tail large enough to match split start marker.
        if (this.rawBuffer.length > this.startMarker.length + 16) {
          this.rawBuffer = this.rawBuffer.slice(-(this.startMarker.length + 16));
        }
        return { delta: "", finished: null };
      }
      this.started = true;
      let afterStart = startIdx + this.startMarker.length;
      if (this.rawBuffer[afterStart] === "\r") afterStart += 1;
      if (this.rawBuffer[afterStart] === "\n") afterStart += 1;
      this.rawBuffer = this.rawBuffer.slice(afterStart);
    }

    const endIdx = this.rawBuffer.indexOf(this.endMarker);
    if (endIdx < 0) {
      // Emit safe prefix while retaining enough tail for a split end marker.
      const keep = this.endMarker.length + 4;
      if (this.rawBuffer.length > keep) {
        const emit = this.rawBuffer.slice(0, this.rawBuffer.length - keep);
        this.rawBuffer = this.rawBuffer.slice(this.rawBuffer.length - keep);
        return { delta: this.capDelta(emit), finished: null };
      }
      return { delta: "", finished: null };
    }

    const beforeEnd = this.rawBuffer.slice(0, endIdx).replace(/\r?\n$/, "");
    const tail = this.rawBuffer.slice(endIdx + this.endMarker.length);
    const newlineIdx = tail.indexOf("\n");
    // Wait for end of marker line so exit code and cwd are complete.
    if (newlineIdx < 0 && tail.length < 256) {
      return { delta: "", finished: null };
    }

    const metaLine = (newlineIdx >= 0 ? tail.slice(0, newlineIdx) : tail).trim();
    let exitCode: number | null = null;
    let cwd: string | null = null;
    // Expected format: ":<exitCode>:<pwd>"
    const match = metaLine.match(/^:(\d+):(.*)$/);
    if (match) {
      exitCode = Number.parseInt(match[1], 10);
      cwd = match[2].trim() || null;
    }

    const delta = this.capDelta(beforeEnd);
    return {
      delta,
      finished: {
        done: true,
        output: delta,
        exitCode,
        cwd,
        truncated: this.truncated,
      },
    };
  }

  private capDelta(text: string): string {
    if (!text || this.truncated) return "";
    const remaining = this.maxOutputBytes - this.emittedLength;
    if (remaining <= 0) {
      this.truncated = true;
      return "";
    }
    if (text.length > remaining) {
      this.truncated = true;
      this.emittedLength += remaining;
      return `${text.slice(0, remaining)}\n[orivelo: output truncated at ${this.maxOutputBytes} bytes]`;
    }
    this.emittedLength += text.length;
    return text;
  }
}

/**
 * Checks whether a shell command is potentially destructive and requires
 * explicit user confirmation before execution.
 */
export function requiresExecutionConfirmation(command: string): boolean {
  return isDestructiveCommand(command);
}

/**
 * Strips common ANSI CSI escape sequences for clean non-TTY log parsing.
 */
export function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}
