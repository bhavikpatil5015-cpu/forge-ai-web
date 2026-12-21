import { ArrowUp } from "lucide-react";
import type { Conversation, Mode } from "@/lib/workspace";
import { MessageList } from "./messages";
import { Composer } from "./composer";
import type { Chat } from "./use-conversations";
type Props = { current?: Conversation; chat: Chat };
export function AssistantWorkspace(props: Props) {
  return <ChatWorkspace {...props} view="assistant" />;
}
export function AgentWorkspace(props: Props) {
  return <ChatWorkspace {...props} view="agent" />;
}
function ChatWorkspace({ view, current, chat }: { view: Mode } & Props) {
  const { handleSend, busy, regenerate, flash } = chat;
  return (
    <div className="chat-shell">
      <div className="chat-feed">
        {!current?.messages.length ? (
          <div className="empty-chat">
            <span className="mark">✦</span>
            <h1>
              {view === "agent"
                ? "What shall we build?"
                : "What can I help you with?"}
            </h1>
            <p className="muted">
              {view === "agent"
                ? "Plan complex work and see each step clearly."
                : "Ask anything. Think clearly. Move forward."}
            </p>
            <div className="prompts">
              {(view === "agent"
                ? [
                    "Plan a product launch",
                    "Break down a software project",
                    "Outline a research workflow",
                    "Create a project roadmap",
                  ]
                : [
                    "Help me write a clear proposal",
                    "Explain a complex idea simply",
                    "Brainstorm a product concept",
                    "Review my approach to a problem",
                  ]
              ).map((p) => (
                <button
                  className="prompt"
                  key={p}
                  onClick={() => handleSend(p)}
                >
                  {p} <ArrowUp size={14} style={{ float: "right" }} />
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
          <div className="message">
            <span className="avatar">✦</span>
            <div className="message-card">
              <span className="muted" role="status">
                {chat.progress?.stage ?? "Starting…"}
              </span>
              <div style={{ whiteSpace: "pre-wrap" }}>
                {chat.progress?.content}
              </div>
            </div>
          </div>
        )}
      </div>
      <Composer view={view} chat={chat} />
    </div>
  );
}
