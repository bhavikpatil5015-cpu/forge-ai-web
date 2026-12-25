"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import Editor, { type Monaco, type OnMount, type OnValidate } from "@monaco-editor/react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { getLanguageForPath } from "@/lib/ide/languages";
import type { CursorPosition, IdeEditorSettings } from "@/lib/ide/workspace-state";

export interface IdeDiagnosticMarker {
  path: string;
  line: number;
  column: number;
  message: string;
  severity: "error" | "warning" | "info";
  source: "monaco";
}

function detectTheme(): "orivelo-dark" | "orivelo-light" {
  if (typeof document === "undefined") return "orivelo-dark";
  return document.documentElement.getAttribute("data-theme") === "light"
    ? "orivelo-light"
    : "orivelo-dark";
}

let themesRegistered = false;

function registerOriveloThemes(monaco: Monaco) {
  if (themesRegistered) return;
  themesRegistered = true;

  monaco.editor.defineTheme("orivelo-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: "e6edf3", background: "0d1117" },
      { token: "comment", foreground: "8b949e", fontStyle: "italic" },
      { token: "keyword", foreground: "ff7b72" },
      { token: "string", foreground: "a5d6ff" },
      { token: "number", foreground: "79c0ff" },
      { token: "type", foreground: "ffa657" },
      { token: "type.identifier", foreground: "ffa657" },
      { token: "function", foreground: "d2a8ff" },
      { token: "identifier", foreground: "e6edf3" },
      { token: "variable", foreground: "ffa657" },
      { token: "tag", foreground: "7ee787" },
      { token: "attribute.name", foreground: "79c0ff" },
      { token: "attribute.value", foreground: "a5d6ff" },
      { token: "delimiter", foreground: "8b949e" },
    ],
    colors: {
      "editor.background": "#0d1117",
      "editor.foreground": "#e6edf3",
      "editor.lineHighlightBackground": "#161b2280",
      "editor.selectionBackground": "#1f6feb44",
      "editor.inactiveSelectionBackground": "#1f6feb22",
      "editorCursor.foreground": "#58a6ff",
      "editorLineNumber.foreground": "#484f58",
      "editorLineNumber.activeForeground": "#e6edf3",
      "editorGutter.background": "#0d1117",
      "editorIndentGuide.background": "#21262d",
      "editorIndentGuide.activeBackground": "#30363d",
      "editorWidget.background": "#161b22",
      "editorWidget.border": "#30363d",
      "editorBracketMatch.background": "#3fb95026",
      "editorBracketMatch.border": "#3fb95088",
      "input.background": "#0d1117",
      "input.border": "#30363d",
      "input.foreground": "#e6edf3",
      "list.hoverBackground": "#1f242c",
      "list.activeSelectionBackground": "#1f6feb33",
      "list.activeSelectionForeground": "#e6edf3",
      "scrollbarSlider.background": "#30363d80",
      "scrollbarSlider.hoverBackground": "#484f58b0",
      "minimap.background": "#0d1117",
    },
  });

  monaco.editor.defineTheme("orivelo-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "", foreground: "18181b", background: "fafafa" },
      { token: "comment", foreground: "71717a", fontStyle: "italic" },
      { token: "keyword", foreground: "09090b", fontStyle: "bold" },
      { token: "string", foreground: "52525b" },
      { token: "number", foreground: "27272a" },
      { token: "type", foreground: "09090b" },
      { token: "delimiter", foreground: "71717a" },
    ],
    colors: {
      "editor.background": "#fafafa",
      "editor.foreground": "#18181b",
      "editor.lineHighlightBackground": "#f4f4f5",
      "editor.selectionBackground": "#e4e4e7",
      "editorCursor.foreground": "#09090b",
      "editorLineNumber.foreground": "#a1a1aa",
      "editorLineNumber.activeForeground": "#18181b",
      "editorGutter.background": "#f4f4f5",
      "editorIndentGuide.background": "#e4e4e7",
      "editorIndentGuide.activeBackground": "#a1a1aa",
      "editorWidget.background": "#ffffff",
      "editorWidget.border": "#e4e4e7",
      "editorBracketMatch.background": "#e4e4e7",
      "editorBracketMatch.border": "#71717a",
      "minimap.background": "#f4f4f5",
    },
  });
}

let tsConfigured = false;

function configureLanguageServices(monaco: Monaco) {
  if (tsConfigured) return;
  tsConfigured = true;

  const tsLang = monaco.languages.typescript;
  if (!tsLang) return;

  const compilerDefaults = {
    allowJs: true,
    allowNonTsExtensions: true,
    target: tsLang.ScriptTarget.ES2022,
    module: tsLang.ModuleKind.ESNext,
    moduleResolution: tsLang.ModuleResolutionKind.NodeJs,
    jsx: tsLang.JsxEmit.ReactJSX,
    noEmit: true,
    esModuleInterop: true,
    skipLibCheck: true,
  };

  tsLang.typescriptDefaults.setCompilerOptions(compilerDefaults);
  tsLang.javascriptDefaults.setCompilerOptions(compilerDefaults);
  tsLang.typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
  });
  tsLang.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
  });
}

export interface IdeMonacoEditorProps {
  projectId: string;
  path: string;
  value: string;
  settings: IdeEditorSettings;
  initialCursor?: CursorPosition | null;
  revealPosition?: { line: number; column: number; nonce: number } | null;
  readOnly?: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onCursorChange?: (pos: CursorPosition) => void;
  onDiagnosticsChange?: (path: string, markers: IdeDiagnosticMarker[]) => void;
  onOpenCommandPalette?: () => void;
  onEditorReady?: (api: IdeMonacoHandle | null) => void;
}

export interface IdeMonacoHandle {
  focus: () => void;
  undo: () => void;
  redo: () => void;
  find: () => void;
  replace: () => void;
  format: () => void;
  openCommandPalette: () => void;
  goToLine: (line: number, column?: number) => void;
}

export default function IdeMonacoEditor({
  projectId,
  path,
  value,
  settings,
  initialCursor,
  revealPosition,
  readOnly = false,
  onChange,
  onSave,
  onCursorChange,
  onDiagnosticsChange,
  onOpenCommandPalette,
  onEditorReady,
}: IdeMonacoEditorProps) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const [theme, setTheme] = useState<"orivelo-dark" | "orivelo-light">(detectTheme);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const onSaveRef = useRef(onSave);
  const onOpenPaletteRef = useRef(onOpenCommandPalette);
  const onCursorRef = useRef(onCursorChange);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    onOpenPaletteRef.current = onOpenCommandPalette;
  }, [onOpenCommandPalette]);
  useEffect(() => {
    onCursorRef.current = onCursorChange;
  }, [onCursorChange]);

  const lang = getLanguageForPath(path);
  const modelUri = `file:///orivelo/${encodeURIComponent(projectId)}/${path}`;

  // Track app light/dark mode dynamically.
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      setTheme(detectTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  // Sync reveal requests (e.g., clicking Search result or Problems diagnostic).
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !revealPosition) return;
    const pos = { lineNumber: revealPosition.line, column: revealPosition.column || 1 };
    editor.setPosition(pos);
    editor.revealPositionInCenter(pos);
    editor.focus();
  }, [revealPosition]);

  // Apply initial cursor position when switching file tabs.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !initialCursor) return;
    editor.setPosition(initialCursor);
    editor.revealPositionInCenterIfOutsideViewport(initialCursor);
  }, [path, initialCursor]);

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      setLoadError(null);

      registerOriveloThemes(monaco);
      configureLanguageServices(monaco);
      monaco.editor.setTheme(detectTheme());

      // Keyboard shortcuts
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        onSaveRef.current();
      });
      editor.addCommand(
        monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyP,
        () => {
          if (onOpenPaletteRef.current) {
            onOpenPaletteRef.current();
          } else {
            editor.trigger("ide", "editor.action.quickCommand", null);
          }
        },
      );

      editor.onDidChangeCursorPosition((ev) => {
        onCursorRef.current?.({
          lineNumber: ev.position.lineNumber,
          column: ev.position.column,
        });
      });

      const handle: IdeMonacoHandle = {
        focus: () => editor.focus(),
        undo: () => editor.trigger("ide", "undo", null),
        redo: () => editor.trigger("ide", "redo", null),
        find: () => editor.trigger("ide", "actions.find", null),
        replace: () => editor.trigger("ide", "editor.action.startFindReplaceAction", null),
        format: () => {
          void editor.getAction("editor.action.formatDocument")?.run();
        },
        openCommandPalette: () => {
          editor.trigger("ide", "editor.action.quickCommand", null);
        },
        goToLine: (line, column = 1) => {
          const pos = { lineNumber: line, column };
          editor.setPosition(pos);
          editor.revealPositionInCenter(pos);
          editor.focus();
        },
      };
      onEditorReady?.(handle);
    },
    [onEditorReady],
  );

  // Clean up handle reference on unmount (keep models managed by Monaco).
  useEffect(() => {
    return () => {
      onEditorReady?.(null);
      editorRef.current = null;
    };
  }, [onEditorReady]);

  const handleValidate: OnValidate = useCallback(
    (markers) => {
      if (!onDiagnosticsChange) return;
      const mapped: IdeDiagnosticMarker[] = markers.slice(0, 100).map((m) => ({
        path,
        line: m.startLineNumber,
        column: m.startColumn,
        message: m.message,
        severity:
          m.severity >= 8 ? "error" : m.severity >= 4 ? "warning" : "info",
        source: "monaco",
      }));
      onDiagnosticsChange(path, mapped);
    },
    [onDiagnosticsChange, path],
  );

  if (loadError) {
    return (
      <div className="ide-editor-fallback" role="alert">
        <AlertTriangle size={18} />
        <div>
          <strong>Editor failed to load</strong>
          <p className="muted" style={{ margin: "4px 0 10px", fontSize: 12.5 }}>
            {loadError}. Check your network connection and retry. Your files remain safely stored locally.
          </p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setLoadError(null);
              setRetryKey((k) => k + 1);
            }}
          >
            <RotateCw size={12} /> Retry editor
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ide-monaco-container" aria-label={`Editing ${path}`}>
      <Editor
        key={retryKey}
        height="100%"
        width="100%"
        path={modelUri}
        language={lang.id}
        value={value}
        theme={theme}
        keepCurrentModel
        onChange={(next) => onChange(next ?? "")}
        onMount={handleMount}
        onValidate={handleValidate}
        loading={
          <div className="ide-editor-loading">
            <span>Loading Monaco Editor…</span>
          </div>
        }
        options={{
          readOnly,
          fontSize: settings.fontSize,
          fontFamily: "var(--font-mono), ui-monospace, SFMono-Regular, Menlo, monospace",
          tabSize: settings.tabSize,
          insertSpaces: true,
          wordWrap: settings.wordWrap,
          minimap: { enabled: settings.minimap },
          lineNumbers: settings.lineNumbers,
          bracketPairColorization: { enabled: settings.bracketPairColorization },
          automaticLayout: true,
          folding: true,
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          cursorBlinking: "smooth",
          renderLineHighlight: "all",
          padding: { top: 10, bottom: 12 },
          suggestOnTriggerCharacters: true,
          quickSuggestions: lang.richIntelligence,
          fixedOverflowWidgets: true,
        }}
      />
    </div>
  );
}
