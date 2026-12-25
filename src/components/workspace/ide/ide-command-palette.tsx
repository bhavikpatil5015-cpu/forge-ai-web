"use client";

import { useMemo, useState } from "react";
import { Command, FileCode2 } from "lucide-react";

export interface PaletteAction {
  id: string;
  label: string;
  shortcut?: string;
  category: "Action" | "File";
  run: () => void;
}

export function IdeCommandPalette(props: {
  open: boolean;
  actions: PaletteAction[];
  filePaths: string[];
  onOpenFile: (path: string) => void;
  onClose: () => void;
}) {
  if (!props.open) return null;
  return <IdeCommandPaletteInner {...props} />;
}

function IdeCommandPaletteInner({
  actions,
  filePaths,
  onOpenFile,
  onClose,
}: {
  open: boolean;
  actions: PaletteAction[];
  filePaths: string[];
  onOpenFile: (path: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  const items = useMemo<PaletteAction[]>(() => {
    const q = query.trim().toLowerCase();
    const fileItems: PaletteAction[] = filePaths.map((p) => ({
      id: `file:${p}`,
      label: p,
      category: "File",
      run: () => onOpenFile(p),
    }));
    const all = q.startsWith(">")
      ? actions.filter((a) => a.label.toLowerCase().includes(q.slice(1).trim()))
      : [...actions, ...fileItems].filter((a) =>
          !q || a.label.toLowerCase().includes(q),
        );
    return all.slice(0, 40);
  }, [actions, filePaths, onOpenFile, query]);

  return (
    <div className="ide-palette-backdrop" onClick={onClose}>
      <div
        className="ide-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          className="ide-palette-input"
          autoFocus
          placeholder="Type a command or file name… (Esc to close)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelected((s) => Math.min(s + 1, Math.max(0, items.length - 1)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelected((s) => Math.max(0, s - 1));
            } else if (e.key === "Enter" && items[selected]) {
              e.preventDefault();
              items[selected].run();
              onClose();
            }
          }}
        />
        <div className="ide-palette-list">
          {items.length === 0 ? (
            <p className="ide-empty-note">No matching commands or files.</p>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`ide-palette-item ${idx === selected ? "is-selected" : ""}`}
                onMouseEnter={() => setSelected(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
              >
                <span className="ide-palette-label">
                  {item.category === "File" ? (
                    <FileCode2 size={13} style={{ color: "var(--muted)", flex: "none" }} />
                  ) : (
                    <Command size={13} style={{ color: "var(--muted)", flex: "none" }} />
                  )}
                  <span>{item.label}</span>
                </span>
                {item.shortcut && <kbd className="ide-kbd">{item.shortcut}</kbd>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
