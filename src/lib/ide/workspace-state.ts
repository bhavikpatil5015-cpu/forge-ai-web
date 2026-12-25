/**
 * Orivelo AI — Phase 6.2 IDE Persistent Layout & Editor Settings
 *
 * Stores user-scoped and project-scoped IDE preferences safely in localStorage:
 * - Editor settings (font size, tab size, word wrap, minimap, line numbers, auto-save)
 * - Per-project open tabs, active file, split pane file, cursor positions
 * - Panel visibility and dimensions
 *
 * Strict user/project key isolation ensures zero cross-account or cross-project leakage.
 */

export interface IdeEditorSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: "on" | "off";
  minimap: boolean;
  lineNumbers: "on" | "off";
  autoSave: boolean;
  autoSaveDelayMs: number;
  formatOnSave: boolean;
  bracketPairColorization: boolean;
}

export const DEFAULT_IDE_SETTINGS: IdeEditorSettings = {
  fontSize: 13,
  tabSize: 2,
  wordWrap: "on",
  minimap: false,
  lineNumbers: "on",
  autoSave: true,
  autoSaveDelayMs: 900,
  formatOnSave: false,
  bracketPairColorization: true,
};

export interface CursorPosition {
  lineNumber: number;
  column: number;
}

export interface IdeProjectViewState {
  openTabs: string[];
  activeFilePath: string | null;
  splitFilePath: string | null;
  splitEnabled: boolean;
  cursors: Record<string, CursorPosition>;
  sidebarOpen: boolean;
  sidebarWidth: number;
  bottomPanelOpen: boolean;
  bottomPanelHeight: number;
  previewOpen: boolean;
}

export const DEFAULT_PROJECT_VIEW_STATE: IdeProjectViewState = {
  openTabs: [],
  activeFilePath: null,
  splitFilePath: null,
  splitEnabled: false,
  cursors: {},
  sidebarOpen: true,
  sidebarWidth: 248,
  bottomPanelOpen: false,
  bottomPanelHeight: 240,
  previewOpen: false,
};

export function ideSettingsKey(userId: string): string {
  return `orivelo:ide:settings:${userId}`;
}

export function ideProjectStateKey(userId: string, projectId: string): string {
  return `orivelo:ide:state:${userId}:${projectId}`;
}

export function loadIdeSettings(userId: string): IdeEditorSettings {
  if (typeof window === "undefined") return { ...DEFAULT_IDE_SETTINGS };
  try {
    const raw = localStorage.getItem(ideSettingsKey(userId));
    if (!raw) return { ...DEFAULT_IDE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<IdeEditorSettings>;
    return {
      fontSize: clampInt(parsed.fontSize, 10, 24, DEFAULT_IDE_SETTINGS.fontSize),
      tabSize: clampInt(parsed.tabSize, 2, 8, DEFAULT_IDE_SETTINGS.tabSize),
      wordWrap: parsed.wordWrap === "off" ? "off" : "on",
      minimap: Boolean(parsed.minimap),
      lineNumbers: parsed.lineNumbers === "off" ? "off" : "on",
      autoSave: parsed.autoSave !== false,
      autoSaveDelayMs: clampInt(parsed.autoSaveDelayMs, 300, 10000, DEFAULT_IDE_SETTINGS.autoSaveDelayMs),
      formatOnSave: Boolean(parsed.formatOnSave),
      bracketPairColorization: parsed.bracketPairColorization !== false,
    };
  } catch {
    return { ...DEFAULT_IDE_SETTINGS };
  }
}

export function saveIdeSettings(userId: string, settings: IdeEditorSettings): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ideSettingsKey(userId), JSON.stringify(settings));
  } catch {
    // Quota or private mode — keep running with in-memory settings.
  }
}

export function loadIdeProjectState(
  userId: string,
  projectId: string,
  validPaths: Set<string>,
): IdeProjectViewState {
  if (typeof window === "undefined") return { ...DEFAULT_PROJECT_VIEW_STATE };
  try {
    const raw = localStorage.getItem(ideProjectStateKey(userId, projectId));
    if (!raw) return { ...DEFAULT_PROJECT_VIEW_STATE };
    const parsed = JSON.parse(raw) as Partial<IdeProjectViewState>;
    const openTabs = Array.isArray(parsed.openTabs)
      ? parsed.openTabs.filter((p): p is string => typeof p === "string" && validPaths.has(p)).slice(0, 24)
      : [];
    const activeFilePath =
      typeof parsed.activeFilePath === "string" && validPaths.has(parsed.activeFilePath)
        ? parsed.activeFilePath
        : openTabs[0] ?? null;
    const splitFilePath =
      typeof parsed.splitFilePath === "string" && validPaths.has(parsed.splitFilePath)
        ? parsed.splitFilePath
        : null;
    const cursors: Record<string, CursorPosition> = {};
    if (parsed.cursors && typeof parsed.cursors === "object") {
      for (const [k, v] of Object.entries(parsed.cursors)) {
        if (
          validPaths.has(k) &&
          v &&
          typeof v.lineNumber === "number" &&
          typeof v.column === "number"
        ) {
          cursors[k] = {
            lineNumber: Math.max(1, Math.floor(v.lineNumber)),
            column: Math.max(1, Math.floor(v.column)),
          };
        }
      }
    }
    return {
      openTabs,
      activeFilePath,
      splitFilePath,
      splitEnabled: Boolean(parsed.splitEnabled && splitFilePath),
      cursors,
      sidebarOpen: typeof parsed.sidebarOpen === "boolean" ? parsed.sidebarOpen : true,
      sidebarWidth: clampInt(parsed.sidebarWidth, 180, 480, DEFAULT_PROJECT_VIEW_STATE.sidebarWidth),
      bottomPanelOpen: Boolean(parsed.bottomPanelOpen),
      bottomPanelHeight: clampInt(parsed.bottomPanelHeight, 120, 520, DEFAULT_PROJECT_VIEW_STATE.bottomPanelHeight),
      previewOpen: Boolean(parsed.previewOpen),
    };
  } catch {
    return { ...DEFAULT_PROJECT_VIEW_STATE };
  }
}

export function saveIdeProjectState(
  userId: string,
  projectId: string,
  state: IdeProjectViewState,
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ideProjectStateKey(userId, projectId), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors for non-critical UI layout state.
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}
