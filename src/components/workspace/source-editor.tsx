import { basicSetup } from "codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { json } from "@codemirror/lang-json";
import { openSearchPanel } from "@codemirror/search";
import { undo, redo, indentWithTab } from "@codemirror/commands";
import { useEffect, useRef, useEffectEvent } from "react";
import { Redo2, Search, Undo2 } from "lucide-react";

const oriveloEditorTheme = EditorView.theme({
  "&": {
    color: "var(--ink)",
    backgroundColor: "var(--code-bg)",
    fontSize: "13px",
    height: "100%",
  },
  ".cm-content": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.6",
    padding: "10px 0",
    caretColor: "var(--accent)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--accent)",
    borderLeftWidth: "2px",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--accent-soft)",
  },
  ".cm-activeLine": {
    backgroundColor: "rgba(128, 128, 140, 0.08)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "rgba(128, 128, 140, 0.12)",
    color: "var(--ink)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--sidebar)",
    color: "var(--muted)",
    borderRight: "1px solid var(--line)",
    fontSize: "11.5px",
  },
  ".cm-panels": {
    backgroundColor: "var(--surface)",
    color: "var(--ink)",
    borderColor: "var(--line)",
  },
  ".cm-panel.cm-search input": {
    backgroundColor: "var(--bg)",
    color: "var(--ink)",
    border: "1px solid var(--line)",
    borderRadius: "6px",
    padding: "3px 7px",
  },
  ".cm-panel.cm-search button": {
    backgroundColor: "var(--surface-2)",
    color: "var(--ink)",
    border: "1px solid var(--line)",
    borderRadius: "6px",
    padding: "3px 8px",
  },
  ".cm-foldGutter .cm-gutterElement": {
    color: "var(--muted)",
    padding: "0 4px",
  },
  ".cm-matchingBracket": {
    backgroundColor: "var(--accent-soft)",
    outline: "1px solid var(--accent-border)",
  },
});

export default function SourceEditor({
  path,
  value,
  change,
}: {
  path: string;
  value: string;
  change: (s: string) => void;
}) {
  const parent = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null);
  const changed = useEffectEvent(change);
  const initial = useEffectEvent(() => value);
  const ext = path.split(".").pop()?.toLowerCase() ?? "";

  useEffect(() => {
    const syntax = /^[cm]?[jt]sx?$/.test(ext)
      ? javascript({ typescript: ext.includes("ts"), jsx: ext.endsWith("x") })
      : ext === "py"
        ? python()
        : ext === "css"
          ? css()
          : ext === "html"
            ? html()
            : ext === "json"
              ? json()
              : [];
    const editor = new EditorView({
      parent: parent.current!,
      doc: initial(),
      extensions: [
        basicSetup,
        oriveloEditorTheme,
        keymap.of([indentWithTab]),
        syntax,
        EditorView.contentAttributes.of({ "aria-label": "Edit " + path }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changed(u.state.doc.toString());
        }),
      ],
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [ext, path]);

  useEffect(() => {
    const editor = view.current;
    if (editor && value !== editor.state.doc.toString())
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
      });
  }, [value]);

  return (
    <div className="source-editor-shell">
      <div className="studio-editor-actions-bar">
        <span className="pill" style={{ fontFamily: "var(--font-mono)" }}>
          {ext || "text"}
        </span>
        <button
          type="button"
          className="studio-tool-btn"
          onClick={() => view.current && openSearchPanel(view.current)}
          title="Find and replace (Ctrl+F)"
        >
          <Search size={12} /> Find / Replace
        </button>
        <button
          type="button"
          className="studio-tool-btn"
          onClick={() => view.current && undo(view.current)}
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={12} /> Undo
        </button>
        <button
          type="button"
          className="studio-tool-btn"
          onClick={() => view.current && redo(view.current)}
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 size={12} /> Redo
        </button>
      </div>
      <div className="source-editor" ref={parent} />
    </div>
  );
}
