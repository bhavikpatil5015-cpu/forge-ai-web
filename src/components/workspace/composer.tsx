import { useEffect, useRef } from "react";
import { ArrowUp, Paperclip, Plus, Square, X } from "lucide-react";
import type { Chat } from "./use-conversations";
import type { Mode } from "@/lib/workspace";
import { RouteIcon } from "./route-icon";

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
}: {
  chat: Chat;
  view: Mode;
  onModeChange?: (mode: Mode) => void;
  onOpenStudio?: () => void;
}) {
  const {
    draft: { text: draft, files },
    busy,
    edit,
    handleSend,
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

  return (
    <div className="composer">
      <div className="composer-box cmp-unified">
        <Attachments files={files} setFiles={setFiles} />
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Message"
          maxLength={12000}
          placeholder="Ask anything…"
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

            <span
              className="cmp-route-pill"
              aria-label="Route automatic model and mode selection enabled"
              title="Route automatically selects the best free model and execution mode"
            >
              <RouteIcon size={16} className="cmp-route-icon" />
              <span className="cmp-route-label">Route</span>
            </span>
          </div>

          <div className="cmp-right">
            {busy ? (
              <button
                type="button"
                className="composer-send-btn active is-stop"
                onClick={chat.stop}
                aria-label="Stop generation"
                title="Stop generating"
              >
                <Square size={10} fill="currentColor" className="cmp-action-icon" />
              </button>
            ) : (
              <button
                type="button"
                className={`composer-send-btn is-send ${draft.trim() ? "active" : ""}`}
                disabled={!draft.trim()}
                onClick={() => handleSend()}
                aria-label="Send message"
                title="Send"
              >
                <ArrowUp size={14} strokeWidth={2.3} className="cmp-action-icon" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
