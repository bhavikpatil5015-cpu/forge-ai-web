/**
 * Orivelo AI — Lightweight Workspace Artifact & Timeline Types
 *
 * Pure TypeScript types for rendering Chat artifacts (archived previews,
 * source files, terminal logs, build/test reports) and execution timelines
 * without any cloud runtime SDK or provider dependency.
 */

export const EXECUTION_STEP_STATUSES = [
  "pending",
  "running",
  "done",
  "failed",
  "skipped",
] as const;

export type ExecutionStepStatus = (typeof EXECUTION_STEP_STATUSES)[number];

export interface ExecutionTimelineStep {
  id: string;
  label: string;
  status: ExecutionStepStatus;
  detail?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface TerminalLogEntry {
  id: string;
  command: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut?: boolean;
  cancelled?: boolean;
  timestamp: number;
}

export interface BuildReport {
  command: string;
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timestamp: number;
}

export interface TestReport {
  command: string;
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timestamp: number;
}

export interface ArtifactSourceFile {
  path: string;
  content: string;
  size: number;
}

export type ChatArtifactStatus =
  | "running"
  | "ready"
  | "stopped"
  | "expired"
  | "failed";

export interface ChatArtifactBase {
  id: string;
  conversationId: string;
  projectId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface PreviewArtifact extends ChatArtifactBase {
  kind: "preview";
  previewUrl: string | null;
  port: number | null;
  framework?: string;
  status: ChatArtifactStatus;
  checkpointId?: string | null;
  error?: string;
}

export interface SourceFilesArtifact extends ChatArtifactBase {
  kind: "files";
  files: ArtifactSourceFile[];
  totalFiles: number;
}

export interface TerminalArtifact extends ChatArtifactBase {
  kind: "terminal";
  entries: TerminalLogEntry[];
}

export interface BuildArtifact extends ChatArtifactBase {
  kind: "build";
  report: BuildReport;
}

export interface TestsArtifact extends ChatArtifactBase {
  kind: "tests";
  report: TestReport;
}

export type ChatArtifact =
  | PreviewArtifact
  | SourceFilesArtifact
  | TerminalArtifact
  | BuildArtifact
  | TestsArtifact;

export function isValidDaytonaPreviewUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return /\.daytona\.(io|work|works)$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}
