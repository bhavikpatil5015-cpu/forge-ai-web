import { useMemo, useRef, useEffect } from "react";
import { Plus, X, ArrowUp, Square, Paperclip, Sparkles, Code2 } from "lucide-react";
import type { Chat } from "./use-conversations";
import type { Mode } from "@/lib/workspace";
import { routeIntent } from "@/lib/router";

function Attachments({
  files,
  setFiles,
}: {
  files: File[];
  setFiles: (files: File[]) => void;
}) {
  if (!files.length) return null;
  return (
    <div className="composer-attachments">
      {files.map((f, i) => (
        <span className="attachment" key={`${f.name}-${i}`}>
          <Paperclip size={12} aria-hidden="true" />
          <span className="attachment-name">{f.name}</span>
          <button
            type="button"
            className="iconbtn attachment-remove"
            aria-label={`Remove ${f.name}`}
            onClick={() => setFiles(files.filter((_, n) => n !== i))}
          >
            <X size={11} />
          </button>
        </span>
      ))}
    </div>
  );
}

export function Composer({
  chat,
  view,
  onModeChange,
  onOpenStudio,
}: {
  chat: Chat;
  view: Mode;
  onModeChange: (mode: Mode) => void;
  onOpenStudio?: () => void;
}) {
  const {
    draft: { text: draft, files },
    busy,
    edit,
    handleSend,
    autoMode,
    setAutoMode,
  } = chat;
  const setDraft = (text: string) => edit({ text });
  const setFiles = (files: File[]) => edit({ files });
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const previewRoute = useMemo(
    () =>
      autoMode
        ? routeIntent(draft, { hasFiles: files.length > 0 })
        : null,
    [autoMode, draft, files.length],
  );

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 180) + "px";
  }, [draft]);

  return (
    <div className="composer">
      <div className="composer-box">
        <Attachments files={files} setFiles={setFiles} />
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Message"
          maxLength={12000}
          placeholder={
            autoMode
              ? "Ask, plan, or describe what to build…"
              : view === "agent"
                ? "Describe a goal to break into steps and plan…"
                : "Ask anything…"
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              !e.repeat
            ) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <div className="composer-tools">
          <div className="composer-tools-left">
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.csv"
              multiple
              hidden
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files || [])]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="composer-add-btn"
              aria-label="Attach files"
              title="Attach TXT, MD, or CSV (max 64 KiB)"
              onClick={() => fileRef.current?.click()}
            >
              <Plus size={16} />
            </button>
            <span
              className="composer-model-pill"
              title={
                previewRoute
                  ? previewRoute.reason
                  : "Model selection is managed server-side by the configured runtime"
              }
            >
              <Sparkles size={11} style={{ color: "var(--accent)" }} aria-hidden="true" />
              <span>
                {previewRoute
                  ? previewRoute.label
                  : view === "agent"
                    ? "Text-only Agent"
                    : "Server Runtime"}
              </span>
            </span>
            {previewRoute?.suggestStudio && onOpenStudio && (
              <button
                type="button"
                className="studio-tool-btn"
                onClick={onOpenStudio}
                title="Open Code Studio for local file editing, diffs & QuickJS"
              >
                <Code2 size={11} />
                <span>Code Studio</span>
              </button>
            )}
          </div>

          {busy ? (
            <button
              type="button"
              className="composer-send-btn active"
              onClick={chat.stop}
              aria-label="Stop generation"
              title="Stop"
            >
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              className={`composer-send-btn ${draft.trim() ? "active" : ""}`}
              disabled={!draft.trim()}
              onClick={() => handleSend()}
              aria-label="Send message"
              title="Send"
            >
              <ArrowUp size={15} strokeWidth={2.3} />
            </button>
          )}
        </div>
      </div>

      <div className="composer-mode-bar" role="tablist" aria-label="Workspace mode">
        <button
          type="button"
          role="tab"
          aria-selected={autoMode}
          className={`mode-tab ${autoMode ? "active" : ""}`}
          onClick={() => setAutoMode(true)}
          title="Automatically route between Assistant, Agent, and Dev Plan"
        >
          Auto
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!autoMode && view === "assistant"}
          className={`mode-tab ${!autoMode && view === "assistant" ? "active" : ""}`}
          onClick={() => {
            setAutoMode(false);
            onModeChange("assistant");
          }}
        >
          Assistant
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!autoMode && view === "agent"}
          className={`mode-tab ${!autoMode && view === "agent" ? "active" : ""}`}
          onClick={() => {
            setAutoMode(false);
            onModeChange("agent");
          }}
        >
          Agent
        </button>
        <span className="composer-hint">
          TXT, MD, CSV · 64 KiB max
        </span>
      </div>
      <p className="composer-disclaimer">
        When Kado is connected, prompts and selected document excerpts are sent
        to Kado; responses may include disclosed sponsored offers.
      </p>
    </div>
  );
}
