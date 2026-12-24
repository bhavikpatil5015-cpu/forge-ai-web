import { useEffect, useRef } from "react";
import { ArrowUp, ChevronDown, Paperclip, Plus, Square, X } from "lucide-react";
import type { Chat } from "./use-conversations";
import type { Mode } from "@/lib/workspace";
import { ModelPickerButton } from "./model-picker";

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
          <Paperclip size={11} aria-hidden="true" />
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

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [draft]);

  const modeValue = autoMode ? "auto" : view;

  return (
    <div className="composer">
      <div className="composer-box cmp-unified">
        <Attachments files={files} setFiles={setFiles} />
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Message"
          maxLength={12000}
          placeholder={
            autoMode
              ? "Ask anything…"
              : view === "agent"
                ? "Describe a goal…"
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
        <div className="cmp-toolbar">
          <div className="cmp-left">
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
              className="cmp-icon-btn"
              aria-label="Attach files"
              title="Attach TXT, MD, or CSV (max 64 KiB)"
              onClick={() => fileRef.current?.click()}
            >
              <Plus size={16} strokeWidth={1.9} />
            </button>

            <label className="cmp-mode-wrap" title="Switch mode">
              <select
                aria-label="Workspace mode"
                className="cmp-mode-select"
                value={modeValue}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === "auto") {
                    setAutoMode(true);
                  } else if (next === "assistant" || next === "agent") {
                    setAutoMode(false);
                    onModeChange(next);
                  }
                }}
              >
                <option value="auto">Auto</option>
                <option value="assistant">Assistant</option>
                <option value="agent">Agent</option>
              </select>
              <ChevronDown size={11} className="cmp-mode-chev" aria-hidden="true" />
            </label>
          </div>

          <div className="cmp-right">
            <ModelPickerButton
              activeMode={view}
              assistantPref={chat.assistantModelPref}
              agentPref={chat.agentModelPref}
              onChangePref={chat.setModelPref}
            />

            {busy ? (
              <button
                type="button"
                className="composer-send-btn active"
                onClick={chat.stop}
                aria-label="Stop generation"
                title="Stop"
              >
                <Square size={10} fill="currentColor" />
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
                <ArrowUp size={14} strokeWidth={2.3} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
