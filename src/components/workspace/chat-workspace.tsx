import { TaskPanel } from "./studio-task";
import { ArrowUpRight, Bot, Sparkles } from "lucide-react";
import type { Conversation, Mode } from "@/lib/workspace";
import { MessageList } from "./messages";
import { Composer } from "./composer";
import { OriveloLogo } from "@/components/orivelo-logo";
import type { Chat } from "./use-conversations";

type Props = {
  userId?: string;
  current?: Conversation;
  chat: Chat;
  onModeChange: (mode: Mode) => void;
  onOpenStudio?: () => void;
};

export function AssistantWorkspace(props: Props) {
  return <ChatWorkspace {...props} view="assistant" />;
}

export function AgentWorkspace(props: Props) {
  return <ChatWorkspace {...props} view="agent" />;
}

const assistantPrompts = [
  "Write a clear project proposal",
  "Explain a complex concept simply",
  "Compare two architecture approaches",
  "Review my draft for clarity",
];

const agentPrompts = [
  "Plan a product beta launch",
  "Break down a software feature",
  "Outline a research workflow",
  "Create a quarterly roadmap",
];

function ChatWorkspace({
  view,
  current,
  chat,
  onModeChange,
  onOpenStudio,
  userId,
}: { view: Mode } & Props) {
  const { handleSend, busy, regenerate, flash } = chat;
  const isAgent = view === "agent";

  return (
    <div className="chat-shell">
      <div className="chat-feed">
        {isAgent && userId && <TaskPanel user={userId} />}
        {!current?.messages.length ? (
          <div className="empty-chat">
            <span className="empty-mark" aria-hidden="true">
              {isAgent ? <Bot size={21} /> : <Sparkles size={21} />}
            </span>
            <h1>{isAgent ? "Agent planning mode" : "How can I help today?"}</h1>
            <p className="empty-sub">
              {isAgent
                ? "Plan deliverables or research public sources with configured read-only tools."
                : "Start a focused conversation with Markdown, tables, code blocks, and optional text attachments."}
            </p>
            {isAgent && (
              <div className="agent-plan-preview" aria-label="Agent stages">
                <span className="pill">1. Goal</span>
                <span className="pill">2. Steps</span>
                <span className="pill">3. Deliverable</span>
                <span className="pill pill-accent">Read-only</span>
              </div>
            )}
            <div className="prompts">
              {(isAgent ? agentPrompts : assistantPrompts).map((p) => (
                <button
                  type="button"
                  className="prompt"
                  key={p}
                  onClick={() => handleSend(p)}
                >
                  <span>{p}</span>
                  <ArrowUpRight size={14} className="prompt-arrow" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <MessageList
            key={current.id}
            messages={current.messages}
            busy={busy}
            regenerate={regenerate}
            flash={flash}
            retry={chat.retry}
          />
        )}

        {(busy || chat.progress) && (
          <div className="stream-card">
            <span className="assistant-avatar" aria-hidden="true">
              <OriveloLogo size={20} />
            </span>
            <div className="assistant-body">
              <div className="thinking-row" role="status">
                {busy && (
                  <span className="thinking-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
                <span>{chat.progress?.stage ?? "Starting…"}</span>
                {busy && (
                  <button type="button" className="pill" onClick={chat.stop}>
                    Cancel
                  </button>
                )}
              </div>
              {!!chat.progress?.steps?.length && (
                <details className="run-log">
                  <summary>
                    Activity · {chat.progress.steps.length} stages
                  </summary>
                  <ol>
                    {chat.progress.steps.map((stage, i) => (
                      <li key={i}>{stage}</li>
                    ))}
                  </ol>
                </details>
              )}
              {chat.progress?.site && (
                <div className="run-log">
                  {chat.progress.site}
                  {chat.progress.image && (
                    <details className="browser-frame">
                      <summary>
                        Browser capture
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          alt="Rendered page capture"
                          src={"data:image/jpeg;base64," + chat.progress.image}
                        />
                      </summary>
                    </details>
                  )}
                </div>
              )}
              {chat.progress?.content && (
                <div
                  style={{
                    whiteSpace: "pre-wrap",
                    marginTop: 8,
                    fontSize: 14,
                    lineHeight: 1.6,
                  }}
                >
                  {chat.progress.content}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <Composer
        view={view}
        chat={chat}
        onModeChange={onModeChange}
        onOpenStudio={onOpenStudio}
      />
    </div>
  );
}
