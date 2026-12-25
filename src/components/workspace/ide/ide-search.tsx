"use client";

import { useMemo, useState } from "react";
import { Replace, Search } from "lucide-react";
import type { ProjectFile } from "@/lib/dev-workspace";

interface MatchItem {
  path: string;
  line: number;
  column: number;
  preview: string;
}

export function IdeSearch({
  files,
  onSelectMatch,
  onReplaceAll,
}: {
  files: ProjectFile[];
  onSelectMatch: (path: string, line: number, column: number) => void;
  onReplaceAll: (query: string, replacement: string, caseSensitive: boolean) => number;
}) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [feedback, setFeedback] = useState("");

  const matches = useMemo<MatchItem[]>(() => {
    const needle = caseSensitive ? query : query.toLowerCase();
    if (!needle.trim()) return [];
    const results: MatchItem[] = [];
    for (const file of files) {
      const lines = file.content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
        const col = hay.indexOf(needle);
        if (col >= 0) {
          results.push({
            path: file.path,
            line: i + 1,
            column: col + 1,
            preview: lines[i].trim().slice(0, 140),
          });
          if (results.length >= 120) return results;
        }
      }
    }
    return results;
  }, [files, query, caseSensitive]);

  function handleReplaceAll() {
    if (!query) return;
    if (
      !window.confirm(
        `Replace all occurrences of "${query}" with "${replacement}" across project files? A safety checkpoint will be saved first.`,
      )
    ) {
      return;
    }
    const count = onReplaceAll(query, replacement, caseSensitive);
    setFeedback(
      count > 0
        ? `Replaced ${count} occurrence${count === 1 ? "" : "s"} (safety checkpoint saved).`
        : "No occurrences replaced.",
    );
  }

  return (
    <div className="ide-sidebar-pane">
      <div className="ide-sidebar-header">
        <span className="ide-sidebar-title">Search</span>
        <div className="ide-sidebar-actions">
          <button
            type="button"
            className={`ide-icon-btn ${caseSensitive ? "is-active" : ""}`}
            onClick={() => setCaseSensitive((v) => !v)}
            title="Match case"
            aria-pressed={caseSensitive}
          >
            <span style={{ fontSize: 10, fontWeight: 700, fontFamily: "var(--font-mono)" }}>Aa</span>
          </button>
          <button
            type="button"
            className={`ide-icon-btn ${showReplace ? "is-active" : ""}`}
            onClick={() => setShowReplace((v) => !v)}
            title="Toggle replace"
            aria-pressed={showReplace}
          >
            <Replace size={13} />
          </button>
        </div>
      </div>

      <div className="ide-search-inputs">
        <div className="ide-search-box">
          <Search size={12} className="ide-search-ico" />
          <input
            className="ide-input"
            style={{ paddingLeft: 26 }}
            aria-label="Search across project"
            placeholder="Search files…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setFeedback("");
            }}
            autoFocus
          />
        </div>
        {showReplace && (
          <div className="ide-replace-row">
            <input
              className="ide-input"
              aria-label="Replace with"
              placeholder="Replace with…"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!query || matches.length === 0}
              onClick={handleReplaceAll}
            >
              All
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className="ide-inline-note" role="status">
          {feedback}
        </div>
      )}

      <div className="ide-tree-scroll">
        {!query.trim() ? (
          <p className="ide-empty-note">
            Search across {files.length} file{files.length === 1 ? "" : "s"}.
          </p>
        ) : matches.length === 0 ? (
          <p className="ide-empty-note">No matches for &ldquo;{query}&rdquo;.</p>
        ) : (
          <>
            <div className="ide-search-count">
              {matches.length}
              {matches.length >= 120 ? "+" : ""} match{matches.length === 1 ? "" : "es"}
            </div>
            {matches.map((m, idx) => (
              <button
                key={`${m.path}:${m.line}:${idx}`}
                type="button"
                className="ide-search-hit"
                onClick={() => onSelectMatch(m.path, m.line, m.column)}
              >
                <span className="ide-search-path">
                  {m.path}:{m.line}:{m.column}
                </span>
                <code className="ide-search-preview">{m.preview}</code>
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
