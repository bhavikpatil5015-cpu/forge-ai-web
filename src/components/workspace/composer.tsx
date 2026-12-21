import { Button } from "@/components/ui/button";
import { useRef } from "react";
import { Paperclip, X, ArrowUp } from "lucide-react";
import type { Chat } from "./use-conversations";
import type { Mode } from "@/lib/workspace";
function Attachments({
  files,
  setFiles,
}: {
  files: File[];
  setFiles: (files: File[]) => void;
}) {
  return (
    <>
      {files.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {files.map((f, i) => (
            <span className="attachment" key={i}>
              <Paperclip size={12} />
              {f.name}
              <button
                className="iconbtn"
                aria-label={`Remove ${f.name}`}
                onClick={() => setFiles(files.filter((_, n) => n !== i))}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
export function Composer({ chat, view }: { chat: Chat; view: Mode }) {
  const {
    draft: { text: draft, files },
    busy,
    edit,
    handleSend,
  } = chat;
  const setDraft = (text: string) => edit({ text });
  const setFiles = (files: File[]) => edit({ files });
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="composer">
      <div className="composer-box">
        <Attachments files={files} setFiles={setFiles} />
        <textarea
          aria-label="Message"
          maxLength={12000}
          placeholder={
            view === "agent"
              ? "Describe the task you want to plan…"
              : "Message Forge AI…"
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
          <div>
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
              className="iconbtn"
              aria-label="Attach files"
              title="Attach files"
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip size={18} />
            </button>
            <span className="muted" style={{ fontSize: 11 }}>
              TXT, MD, CSV · 64 KiB
            </span>
          </div>
          <label className="auth-note">
            <input
              type="checkbox"
              checked={chat.structured}
              onChange={(e) => chat.setStructured(e.target.checked)}
            />{" "}
            JSON
          </label>
          {busy ? (
            <Button size="sm" onClick={chat.stop}>
              Stop
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!draft.trim() || busy}
              onClick={() => handleSend()}
              aria-label="Send message"
            >
              <ArrowUp size={17} />
            </Button>
          )}
        </div>
      </div>
      <p
        className="auth-note"
        style={{ textAlign: "center", margin: "8px 0 0" }}
      >
        Sending shares your prompt and the first 12,000 characters per file with
        the configured AI runtime. Verify important answers.
      </p>
    </div>
  );
}
