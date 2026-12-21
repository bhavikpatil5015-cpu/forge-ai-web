import { ArrowUp, Bot, Sparkles } from "lucide-react";
import type { Conversation, Mode } from "@/lib/workspace";
import { MessageList } from "./messages";
import { Composer } from "./composer";
import type { Chat } from "./use-conversations";

type Props = {
  current?: Conversation;
  chat: Chat;
  onModeChange: (mode: Mode) => void;
};

export function AssistantWorkspace(props: Props) {
  return <ChatWorkspace {...props} view="assistant" />;
}

export function AgentWorkspace(props: Props) {
  return <ChatWorkspace {...props} view="agent" />;
}

function ChatWorkspace({
  view,
  current,
  chat,
  onModeChange,
}: { view: Mode } & Props) {
  const { handleSend, busy, regenerate, flash } = chat;
  return (
    <div className="chat-shell">
      <div className="chat-feed">
        {!current?.messages.length ? (
          <div className="empty-chat">
            <span className="empty-mark" aria-hidden="true">
              {view === "agent" ? <Bot size={26} /> : <Sparkles size={26} />}
            </span>
            <h1>
              {view === "agent" ? "Let’s build" : "How can I help?"}
            </h1>
            <button
              type="button"
              className="empty-mode-pill"
              onClick={() =>
                onModeChange(view === "agent" ? "assistant" : "agent")
              }
              title="Switch mode"
            >
              {view === "agent" ? "Agent mode" : "Assistant mode"}
            </button>
            <div className="prompts">
              {(view === "agent"
                ? [
                    "Plan a product launch",
                    "Break down a software project",
                    "Outline a research workflow",
                    "Create a project roadmap",
                  ]
                : [
                    "Write a clear project proposal",
                    "Explain a complex concept simply",
                    "Brainstorm product ideas",
                    "Review my approach to a problem",
                  ]
              ).map((p) => (
                <button
                  type="button"
                  className="prompt"
                  key={p}
                  onClick={() => handleSend(p)}
                >
                  <span>{p}</span>
                  <ArrowUp size={13} className="prompt-arrow" />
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
        {busy && (
          <div className="message assistant">
            <span className="avatar">✦</span>
            <div className="message-card">
              <span className="muted" role="status">
                {chat.progress?.stage ?? "Starting…"}
              </span>
              {chat.progress?.content && (
                <div style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>
                  {chat.progress.content}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <Composer view={view} chat={chat} onModeChange={onModeChange} />
    </div>
  );
}
