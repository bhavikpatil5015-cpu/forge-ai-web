import { memo, useRef, useEffect } from "react";
import { motion, useReducedMotion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Paperclip, Copy, RefreshCw, Pencil, RotateCcw } from "lucide-react";
import { copyResponse, type Message } from "@/lib/workspace";
import type { Chat } from "./use-conversations";

function formatTime(ts: number) {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      skipHtml
      disallowedElements={["img"]}
      components={{
        a: ({ href, children }) => (
          <a
            href={href?.startsWith("https://") ? href : undefined}
            rel="noopener noreferrer"
            target="_blank"
          >
            {children}
          </a>
        ),
        pre: ({ children }) => <pre className="code-block">{children}</pre>,
      }}
      remarkPlugins={[remarkGfm]}
    >
      {content}
    </ReactMarkdown>
  );
});

type Actions = Pick<Chat, "busy" | "regenerate" | "flash" | "retry">;

function MessageRenderer({
  m,
  busy,
  regenerate,
  retry,
  flash,
}: Actions & { m: Message }) {
  const reduced = useReducedMotion();
  const isUser = m.role === "user";

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
      key={m.id}
      className={`message ${isUser ? "user" : "assistant borderless"}`}
    >
      <div className={isUser ? "user-bubble" : "assistant-body"}>
        {!isUser && (
          <span className="message-time">{formatTime(m.createdAt)}</span>
        )}
        {m.attachments && m.attachments.length > 0 && (
          <div className="message-attachments">
            {m.attachments.map((a, i) => (
              <div className="attachment" key={i}>
                <Paperclip size={11} />
                {a}
              </div>
            ))}
          </div>
        )}
        <div className="markdown">
          <Markdown content={m.content} />
        </div>
        <div className="message-actions">
          {isUser ? (
            <>
              <button
                className="iconbtn msg-action-btn"
                disabled={busy}
                onClick={() => retry(m, true)}
                aria-label="Edit message"
                title="Edit"
              >
                <Pencil size={13} />
              </button>
              <button
                className="iconbtn msg-action-btn"
                disabled={busy}
                onClick={() => retry(m)}
                aria-label="Retry message"
                title="Retry"
              >
                <RotateCcw size={13} />
              </button>
            </>
          ) : (
            <>
              <button
                className="iconbtn msg-action-btn"
                aria-label="Copy response"
                title="Copy"
                onClick={async () => flash(await copyResponse(m.content))}
              >
                <Copy size={13} />
              </button>
              <button
                className="iconbtn msg-action-btn"
                aria-label="Regenerate response"
                title="Regenerate"
                disabled={busy}
                onClick={() => regenerate(m)}
              >
                <RefreshCw size={13} />
              </button>
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}

export const MessageList = memo(function MessageList({
  messages,
  ...actions
}: Actions & { messages: Message[] }) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const last = messages.at(-1)?.id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: reduced ? "instant" : "smooth",
    });
  }, [last, reduced]);
  return (
    <div className="message-stream">
      {messages.map((m) => (
        <MessageRenderer key={m.id} m={m} {...actions} />
      ))}
      <div ref={bottomRef} />
    </div>
  );
});
