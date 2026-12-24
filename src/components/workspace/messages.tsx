import { memo, useRef, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Paperclip,
  Copy,
  Check,
  RefreshCw,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { copyResponse, type Message } from "@/lib/workspace";
import { tokenizeCode } from "@/lib/code-highlight";
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";
import { ChatArtifactsPanel, ExecutionTimeline } from "./chat-artifacts";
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

function CodeBlock({ children }: { children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);

  let language = "code";
  let rawCode = "";
  if (
    children &&
    typeof children === "object" &&
    "props" in children &&
    children.props &&
    typeof children.props === "object"
  ) {
    if (
      "className" in children.props &&
      typeof children.props.className === "string"
    ) {
      const match = /language-([\w+-]+)/.exec(children.props.className);
      if (match) language = match[1];
    }
    if (
      "children" in children.props &&
      typeof children.props.children === "string"
    ) {
      rawCode = children.props.children;
    }
  }
  const highlighted =
    rawCode && rawCode.length <= 24000 ? tokenizeCode(rawCode) : null;

  async function handleCopy() {
    const text = preRef.current?.textContent ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="code-shell">
      <div className="code-header">
        <span>{language}</span>
        <button
          type="button"
          className="code-copy-btn"
          onClick={() => void handleCopy()}
          aria-label="Copy code"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre ref={preRef} className="code-block">
        {highlighted ? (
          <code>
            {highlighted.map((tok, i) =>
              tok.kind === "plain" ? (
                tok.text
              ) : (
                <span key={i} className={`tok-${tok.kind}`}>
                  {tok.text}
                </span>
              ),
            )}
          </code>
        ) : (
          children
        )}
      </pre>
    </div>
  );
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
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
      }}
      remarkPlugins={[remarkGfm]}
    >
      {content}
    </ReactMarkdown>
  );
});

type Actions = Pick<Chat, "busy" | "regenerate" | "flash" | "retry">;

const MessageRenderer = memo(function MessageRenderer({
  m,
  busy,
  regenerate,
  retry,
  flash,
  userId,
}: Actions & { m: Message; userId?: string }) {
  const isUser = m.role === "user";

  return (
    <div className={`message ${isUser ? "user" : "assistant"}`}>
      {!isUser && (
        <span className="assistant-avatar" aria-hidden="true">
          <OriveloLogo size={20} />
        </span>
      )}
      <div className={isUser ? "user-bubble" : "assistant-body"}>
        {!isUser && (
          <div className="message-meta">
            <strong style={{ color: "var(--ink)", fontWeight: 500 }}>
              {BRAND.name} · Generated
            </strong>
            <span>{formatTime(m.createdAt)}</span>
          </div>
        )}
        {m.attachments && m.attachments.length > 0 && (
          <div className="message-attachments">
            {m.attachments.map((a, i) => (
              <div className="attachment" key={i}>
                <Paperclip size={11} aria-hidden="true" />
                {a}
              </div>
            ))}
          </div>
        )}
        {!isUser && !!m.executionTimeline?.length && (
          <ExecutionTimeline
            steps={m.executionTimeline}
            defaultOpen={false}
            label="Execution timeline"
          />
        )}
        <div className="markdown">
          <Markdown content={m.content} />
        </div>
        {!isUser && !!m.artifacts?.length && (
          <ChatArtifactsPanel artifacts={m.artifacts} userId={userId} />
        )}
        <div className="message-actions">
          {isUser ? (
            <>
              <button
                type="button"
                className="iconbtn msg-action-btn"
                disabled={busy}
                onClick={() => retry(m, true)}
                aria-label="Edit message"
                title="Edit"
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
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
                type="button"
                className="iconbtn msg-action-btn"
                aria-label="Copy response"
                title="Copy"
                onClick={async () => flash(await copyResponse(m.content))}
              >
                <Copy size={13} />
              </button>
              <button
                type="button"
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
    </div>
  );
});

export const MessageList = memo(function MessageList({
  messages,
  userId,
  ...actions
}: Actions & { messages: Message[]; userId?: string }) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;

  useEffect(() => {
    const el = bottomRef.current;
    if (!el) return;
    const scroller = el.closest(".chat-feed");
    if (!scroller) {
      el.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const distance =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distance < 180) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  }, [last]);

  return (
    <div className="message-stream">
      {messages.map((m) => (
        <MessageRenderer key={m.id} m={m} userId={userId} {...actions} />
      ))}
      <div ref={bottomRef} />
    </div>
  );
});
