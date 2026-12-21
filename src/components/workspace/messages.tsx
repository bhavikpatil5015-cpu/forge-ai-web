import { memo, useRef, useEffect } from "react";
import { motion, useReducedMotion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Paperclip, Copy, RefreshCw } from "lucide-react";
import { copyResponse, type Message } from "@/lib/workspace";
import type { Chat } from "./use-conversations";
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
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      key={m.id}
      className={`message ${m.role}`}
    >
      <>
        {m.role === "assistant" && <span className="avatar">✦</span>}
        <div className="message-card">
          {m.attachments?.map((a, i) => (
            <div className="attachment" key={i}>
              <Paperclip size={12} />
              {a}
            </div>
          ))}
          <div className="markdown">
            <Markdown content={m.content} />
          </div>
          {m.role === "user" && (
            <div className="message-actions">
              <button
                className="iconbtn"
                disabled={busy}
                onClick={() => retry(m, true)}
              >
                Edit
              </button>
              <button
                className="iconbtn"
                disabled={busy}
                onClick={() => retry(m)}
              >
                Retry
              </button>
            </div>
          )}
          {m.role === "assistant" && (
            <div className="message-actions">
              <button
                className="iconbtn"
                aria-label="Copy response"
                title="Copy response"
                onClick={async () => flash(await copyResponse(m.content))}
              >
                <Copy size={15} />
              </button>
              <button
                className="iconbtn"
                aria-label="Regenerate response"
                title="Regenerate response"
                disabled={busy}
                onClick={() => regenerate(m)}
              >
                <RefreshCw size={15} />
              </button>
            </div>
          )}
        </div>
      </>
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
    <>
      {messages.map((m) => (
        <MessageRenderer key={m.id} m={m} {...actions} />
      ))}
      <div ref={bottomRef} />
    </>
  );
});
