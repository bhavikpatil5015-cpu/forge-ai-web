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
    <>
      <div className="studio-tabs">
        <span className="pill">{ext || "text"}</span>
        {[
          ["Find / Replace", openSearchPanel],
          ["Undo", undo],
          ["Redo", redo],
        ].map(([label, action]) => (
          <button
            className="studio-tab"
            key={String(label)}
            onClick={() => {
              if (view.current && typeof action === "function")
                action(view.current);
            }}
          >
            {String(label)}
          </button>
        ))}
      </div>
      <div className="source-editor" ref={parent} />
    </>
  );
}
