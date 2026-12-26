import { memo, useRef, useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Paperclip,
  Copy,
  Check,
  RefreshCw,
  Pencil,
  RotateCcw,
  ArrowDown,
  ChevronRight,
} from "lucide-react";
import { copyResponse, type Message } from "@/lib/workspace";
import { tokenizeCode } from "@/lib/code-highlight";
import {
  closeIncompleteMarkdown,
  splitMarkdownBlocks,
} from "@/lib/stream-markdown";
import { OriveloLogo } from "@/components/orivelo-logo";
import type { Progress } from "@/lib/orivelo-service";
import {
  ChatArtifactsPanel,
  ExecutionTimeline,
  LiveTerminalPreview,
} from "./chat-artifacts";
import type { Chat } from "./use-conversations";

const REMARK_PLUGINS = [remarkGfm];
const DISALLOWED_ELEMENTS = ["img"];
const STREAM_HIGHLIGHT_LIMIT = 4000;
const STATIC_HIGHLIGHT_LIMIT = 24000;
const AUTO_SCROLL_THRESHOLD_PX = 96;

/** Internal/technical workflow noise hidden from normal conversation UI. */
const HIDDEN_STAGE_PATTERNS = [
  /^starting\b/i,
  /^task started\b/i,
  /^context retrieved\b/i,
  /^assistant$/i,
  /^validating response\b/i,
  /^responding\b/i,
  /^completed$/i,
  /^cancelled$/i,
  /^initializing\b/i,
  /^planned\s+\d+/i,
  /^route:/i,
];

function isNoiseStage(stage: string): boolean {
  const s = stage.trim();
  if (!s) return true;
  return HIDDEN_STAGE_PATTERNS.some((re) => re.test(s));
}

/** Map raw backend stage labels into concise, honest, human-readable status. */
function humanizeStage(stage?: string): string {
  const raw = (stage ?? "").trim();
  if (!raw || /^starting\b/i.test(raw) || /^task started\b/i.test(raw) || /^assistant$/i.test(raw)) {
    return "Thinking…";
  }
  if (/^context retrieved\b/i.test(raw)) return "Reviewing the conversation…";
  if (/^validating response\b/i.test(raw)) return "Checking for errors…";
  if (/^reading attachment/i.test(raw)) return "Reading files…";
  if (/^uploading\b/i.test(raw)) return raw;
  if (/search|tavily|browse|research/i.test(raw)) return "Searching the web…";
  if (/analyz|codegraph|plan/i.test(raw)) return "Analyzing your project…";
  if (/writ|edit|patch|build|generat.*file/i.test(raw)) return "Writing code…";
  if (/test|verify|lint|typecheck/i.test(raw)) return "Running tests…";
  if (/preview|render|capture/i.test(raw)) return "Preparing your preview…";
  if (/sandbox|daytona|linux/i.test(raw)) return "Preparing runtime…";
  return raw;
}

const CodeBlock = memo(function CodeBlock({
  children,
  streaming = false,
}: {
  children?: React.ReactNode;
  streaming?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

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

  const limit = streaming ? STREAM_HIGHLIGHT_LIMIT : STATIC_HIGHLIGHT_LIMIT;
  const highlighted = useMemo(() => {
    if (!rawCode || rawCode.length > limit) return null;
    return tokenizeCode(rawCode);
  }, [rawCode, limit]);

  async function handleCopy() {
    const text = preRef.current?.textContent ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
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
});

const staticMarkdownComponents = {
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a
      href={href?.startsWith("https://") ? href : undefined}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  ),
  pre: ({ children }: { children?: React.ReactNode }) => (
    <CodeBlock>{children}</CodeBlock>
  ),
};

const streamingMarkdownComponents = {
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a
      href={href?.startsWith("https://") ? href : undefined}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  ),
  pre: ({ children }: { children?: React.ReactNode }) => (
    <CodeBlock streaming>{children}</CodeBlock>
  ),
};

const MarkdownBlock = memo(function MarkdownBlock({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  return (
    <ReactMarkdown
      skipHtml
      disallowedElements={DISALLOWED_ELEMENTS}
      components={
        streaming ? streamingMarkdownComponents : staticMarkdownComponents
      }
      remarkPlugins={REMARK_PLUGINS}
    >
      {content}
    </ReactMarkdown>
  );
});

const Markdown = memo(function Markdown({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const { stableBlocks, activeBlock } = useMemo(
    () => splitMarkdownBlocks(content),
    [content],
  );

  const safeActive = useMemo(
    () => (streaming ? closeIncompleteMarkdown(activeBlock) : activeBlock),
    [activeBlock, streaming],
  );

  if (!content) return null;

  return (
    <>
      {stableBlocks.map((block, i) => (
        <MarkdownBlock key={i} content={block} />
      ))}
      {safeActive && (
        <div
          key={`active-${stableBlocks.length}`}
          className={streaming ? "stream-block-active" : undefined}
        >
          <MarkdownBlock content={safeActive} streaming={streaming} />
        </div>
      )}
    </>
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
  onOpenIde,
}: Actions & {
  m: Message;
  userId?: string;
  onOpenIde?: (projectId: string, filePath?: string) => void;
}) {
  const isUser = m.role === "user";

  return (
    <div className={`message ${isUser ? "user" : "assistant"}`}>
      {!isUser && (
        <span className="assistant-avatar" aria-hidden="true">
          <OriveloLogo size={18} />
        </span>
      )}
      <div className={isUser ? "user-bubble" : "assistant-body"}>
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
          <ChatArtifactsPanel
            artifacts={m.artifacts}
            userId={userId}
            onOpenIde={onOpenIde}
          />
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

const StreamingMessage = memo(function StreamingMessage({
  busy,
  progress,
}: {
  busy: boolean;
  progress?: Progress;
}) {
  const hasContent = Boolean(progress?.content);
  const stageText = humanizeStage(progress?.stage);
  const meaningfulSteps = useMemo(
    () => (progress?.steps ?? []).filter((s) => !isNoiseStage(s)),
    [progress?.steps],
  );
  const hasTimeline = Boolean(progress?.timeline?.length);
  const showThinking = busy && !hasContent;

  return (
    <div className="message assistant stream-card" aria-live="polite">
      <span className="assistant-avatar" aria-hidden="true">
        <OriveloLogo size={18} />
      </span>
      <div className="assistant-body">
        {showThinking && (
          <div className="thinking-row" role="status">
            <span className="thinking-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span key={stageText} className="thinking-status-text">
              {stageText}
            </span>
          </div>
        )}
        {hasTimeline ? (
          <ExecutionTimeline
            steps={progress!.timeline!}
            defaultOpen={false}
            label="Activity"
          />
        ) : (
          meaningfulSteps.length > 0 && (
            <details className="run-log">
              <summary className="run-log-summary">
                <ChevronRight size={12} className="run-log-chevron" aria-hidden="true" />
                <span>Activity</span>
              </summary>
              <ol>
                {meaningfulSteps.map((stage, i) => (
                  <li key={i}>{humanizeStage(stage)}</li>
                ))}
              </ol>
            </details>
          )
        )}
        {!!progress?.logs?.length && (
          <LiveTerminalPreview logs={progress.logs} />
        )}
        {progress?.site && (
          <div className="run-log">
            {progress.site}
            {progress.image && (
              <details className="browser-frame">
                <summary>
                  Browser capture
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt="Rendered page capture"
                    src={"data:image/jpeg;base64," + progress.image}
                  />
                </summary>
              </details>
            )}
          </div>
        )}
        {hasContent && progress?.content && (
          <div className="markdown stream-markdown">
            <Markdown content={progress.content} streaming={busy} />
          </div>
        )}
      </div>
    </div>
  );
});

export const MessageList = memo(function MessageList({
  messages,
  userId,
  streaming,
  progress,
  onOpenIde,
  ...actions
}: Actions & {
  messages: Message[];
  userId?: string;
  streaming?: boolean;
  progress?: Progress;
  onStop?: () => void;
  onOpenIde?: (projectId: string, filePath?: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const lastMsgId = messages.at(-1)?.id;
  const streamLen = progress?.content?.length ?? 0;

  // Track manual user scroll intent so auto-scroll immediately yields upward.
  useEffect(() => {
    const el = containerRef.current;
    const scroller = el?.closest<HTMLElement>(".chat-feed");
    if (!scroller) return;

    lastScrollTopRef.current = scroller.scrollTop;

    const updateIntent = () => {
      const top = scroller.scrollTop;
      const distance = scroller.scrollHeight - top - scroller.clientHeight;
      if (top < lastScrollTopRef.current - 4) {
        // User scrolled upward — immediately stop automatic scrolling.
        autoScrollRef.current = false;
      } else if (distance <= AUTO_SCROLL_THRESHOLD_PX) {
        // User returned to the bottom — smoothly re-engage auto-scroll.
        autoScrollRef.current = true;
      }
      setShowScrollBottom(distance > 140);
      lastScrollTopRef.current = top;
    };

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) autoScrollRef.current = false;
    };

    scroller.addEventListener("scroll", updateIntent, { passive: true });
    scroller.addEventListener("wheel", onWheel, { passive: true });

    return () => {
      scroller.removeEventListener("scroll", updateIntent);
      scroller.removeEventListener("wheel", onWheel);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  // Discrete jump when a new message is added (e.g., user sends a prompt).
  useEffect(() => {
    if (!autoScrollRef.current) return;
    const el = containerRef.current;
    const scroller = el?.closest<HTMLElement>(".chat-feed");
    if (!scroller) return;

    const distance =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distance > 16) {
      const reduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollTo({
        top: scroller.scrollHeight,
        behavior: reduced ? "auto" : "smooth",
      });
    }
  }, [lastMsgId]);

  // Frame-synchronized scroll tracking during streaming (zero jitter/shaking).
  useEffect(() => {
    if (!streaming && !progress) return;
    if (!autoScrollRef.current) return;
    if (scrollRafRef.current !== null) return;

    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!autoScrollRef.current) return;
      const scroller = containerRef.current?.closest(".chat-feed");
      if (!scroller) return;
      const target = scroller.scrollHeight - scroller.clientHeight;
      if (target > scroller.scrollTop) {
        scroller.scrollTop = target;
        lastScrollTopRef.current = scroller.scrollTop;
      }
    });
  }, [streaming, progress, streamLen]);

  function scrollToBottom() {
    const scroller = containerRef.current?.closest<HTMLElement>(".chat-feed");
    if (!scroller) return;
    autoScrollRef.current = true;
    setShowScrollBottom(false);
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: reduced ? "auto" : "smooth",
    });
  }

  return (
    <div ref={containerRef} className="message-stream">
      {messages.map((m) => (
        <MessageRenderer
          key={m.id}
          m={m}
          userId={userId}
          onOpenIde={onOpenIde}
          {...actions}
        />
      ))}
      {(streaming || progress) && (
        <StreamingMessage busy={Boolean(streaming)} progress={progress} />
      )}
      {showScrollBottom && (
        <div className="scroll-bottom-anchor">
          <button
            type="button"
            className="scroll-bottom-btn"
            onClick={scrollToBottom}
            aria-label="Scroll to latest message"
            title="Scroll to bottom"
          >
            <ArrowDown size={15} strokeWidth={2} />
          </button>
        </div>
      )}
    </div>
  );
});
