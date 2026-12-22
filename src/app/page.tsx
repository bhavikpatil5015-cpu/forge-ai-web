import Link from "next/link";
import {
  ArrowRight,
  Bot,
  BrainCircuit,
  FileText,
  FlaskConical,
  Layers,
  Lock,
  MessageSquare,
  ShieldCheck,
  Users,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LandingHeader } from "@/components/landing-header";
import { LandingPreview } from "@/components/landing-preview";

const capabilities = [
  {
    icon: MessageSquare,
    title: "Assistant workspace",
    text: "Clean, streaming conversations with Markdown, tables, copyable code blocks, search, pin, and thread management.",
  },
  {
    icon: Bot,
    title: "Structured agent mode",
    text: "Distinct planning workspace that organizes multi-step reasoning, assumptions, and deliverables in text.",
  },
  {
    icon: Users,
    title: "Forge Dev Team",
    text: "Seven-role project board with task assignments, completion tracking, and saved development briefs.",
  },
  {
    icon: FlaskConical,
    title: "Research notebook",
    text: "Capture notes, experiment logs, and conclusions per project inside your cloud-synced workspace.",
  },
  {
    icon: Workflow,
    title: "Sequential workflows",
    text: "Save up to five ordered text steps with explicit manual approval before any authorized runtime run.",
  },
  {
    icon: Lock,
    title: "Verified cloud sync",
    text: "Supabase authentication, row-level security, private 64 KiB text attachments, export, and account deletion.",
  },
];

const faqs = [
  {
    q: "What can I use right now in Forge AI Web?",
    a: "Verified accounts can manage cloud-synced conversations, organize Dev Team tasks, record research notes, upload private TXT/MD/CSV files (up to 64 KiB), and run Assistant or Agent requests when a server-side AI runtime is configured.",
  },
  {
    q: "How are AI responses generated?",
    a: "Inference runs exclusively on the server using the configured provider runtime (such as Kado Managed Free). Browser clients never receive API keys, and Forge shows explicit errors if a runtime is unavailable or rate-limited.",
  },
  {
    q: "Can Agent mode execute shell commands or browse the web?",
    a: "No. Forge AI Web does not simulate tool execution. Agent mode, Dev Team briefs, and workflow steps operate strictly on text and reasoning until an approved execution backend is added.",
  },
  {
    q: "Where is my data stored and can I remove it?",
    a: "Workspace data, preferences, and attachments are scoped to your authenticated user ID via Supabase row-level security. You can export your data as JSON or permanently delete your account from Settings.",
  },
];

export default function Home() {
  return (
    <>
      <LandingHeader />
      <main>
        <section className="hero container">
          <div className="hero-badge hero-enter">
            <span className="forge-dot" aria-hidden="true" />
            <span>Minimalist AI workspace · Built for clarity</span>
          </div>
          <h1 className="hero-enter">
            Focus, plan, and build in one calm workspace.
          </h1>
          <p className="hero-sub hero-enter">
            Forge AI pairs a distraction-free assistant with structured agent
            planning, project briefs, and private cloud sync—without clutter or
            simulated capabilities.
          </p>
          <div className="hero-actions hero-enter-delay">
            <Button asChild variant="accent">
              <Link href="/auth?mode=register">
                Create free account <ArrowRight size={15} />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/workspace">Launch workspace</Link>
            </Button>
          </div>
          <p className="hero-meta hero-enter-delay">
            Verified email or Google sign-in · Cloud-synced · No credit card required
          </p>

          <LandingPreview />
        </section>

        <section className="section container" id="features">
          <div className="section-header">
            <span className="eyebrow">Accurate capabilities</span>
            <h2>Everything useful. Nothing invented.</h2>
            <p className="section-lead">
              Every control in Forge AI Web maps directly to real authentication,
              storage, and inference contracts.
            </p>
          </div>
          <div className="grid-3">
            {capabilities.map(({ icon: Icon, title, text }) => (
              <div className="card feature-card" key={title}>
                <div className="feature-icon" aria-hidden="true">
                  <Icon size={17} />
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="section container" id="modes">
          <div className="section-header">
            <span className="eyebrow">Two distinct modes</span>
            <h2>Conversation when you think. Structure when you plan.</h2>
          </div>
          <div className="grid-2">
            <div className="card split-card">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="feature-icon" aria-hidden="true">
                  <MessageSquare size={17} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>Assistant</h3>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Fast, focused dialogue
                  </span>
                </div>
              </div>
              <ul>
                <li>Real-time SSE streaming with stop and regenerate controls</li>
                <li>Markdown formatting, tables, and copyable code blocks</li>
                <li>Search, rename, pin, and organize conversation threads</li>
                <li>Attach UTF-8 TXT, MD, or CSV files up to 64 KiB</li>
              </ul>
            </div>
            <div className="card split-card">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="feature-icon" aria-hidden="true">
                  <Bot size={17} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>Agent</h3>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Bounded text planning
                  </span>
                </div>
              </div>
              <ul>
                <li>Separates planning, deliverables, and open human actions</li>
                <li>Pairs with the Activity drawer for thread &amp; task context</li>
                <li>Explicitly states limits instead of pretending tools ran</li>
                <li>Works with saved Dev Team briefs and approval workflows</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="section container" id="cortex">
          <div className="card cortex-card">
            <div>
              <span className="eyebrow">
                <BrainCircuit size={13} />
                Forge Cortex
              </span>
              <h2>Memory and reasoning controls, designed honestly.</h2>
              <p className="section-lead" style={{ marginBottom: 16 }}>
                Today, Forge AI Web lets you control conversation context
                sharing, custom instructions, and response language per account.
                Broader cross-project memory and automated orchestration belong
                to Forge Cortex as a future capability—not a simulated toggle.
              </p>
              <span className="pill">Roadmap · Not yet enabled on web</span>
            </div>
            <div className="cortex-pillars">
              <div className="cortex-pillar">
                <Layers size={15} style={{ color: "var(--accent)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Context controls</strong>
                  <span className="muted">Available now: toggle history sharing in Settings.</span>
                </div>
              </div>
              <div className="cortex-pillar">
                <FileText size={15} style={{ color: "var(--accent)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Scoped file grounding</strong>
                  <span className="muted">Available now: attach verified UTF-8 text files.</span>
                </div>
              </div>
              <div className="cortex-pillar">
                <ShieldCheck size={15} style={{ color: "var(--muted)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Long-term memory graph</strong>
                  <span className="muted">Planned: requires separate backend approval.</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section container" id="faq">
          <div className="section-header">
            <span className="eyebrow">FAQ</span>
            <h2>Straight answers.</h2>
          </div>
          <div className="faq-list">
            {faqs.map(({ q, a }) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="section container" id="legal">
          <div className="grid-2">
            <div className="card task-panel">
              <h3>Privacy summary</h3>
              <p className="muted" style={{ lineHeight: 1.6, margin: 0 }}>
                Your conversations, tasks, and attachments are protected by
                per-user row-level security. When Kado Managed Free is enabled,
                prompts and selected excerpts are sent to Kado using a
                pseudonymous identifier. You can export or delete your account
                data at any time inside Settings.
              </p>
            </div>
            <div className="card task-panel">
              <h3>Terms summary</h3>
              <p className="muted" style={{ lineHeight: 1.6, margin: 0 }}>
                Forge AI Web is provided as a text-only workspace preview. Usage
                is subject to server-side rate limits and configured runtime
                availability. Do not rely on AI output without independent
                review, and never upload confidential secrets or binaries.
              </p>
            </div>
          </div>
        </section>

        <section className="cta-section container">
          <span className="eyebrow">Ready to start</span>
          <h2>Open your workspace.</h2>
          <p className="section-lead" style={{ margin: "0 auto 24px" }}>
            Sign in with a verified email or Google account to sync across devices.
          </p>
          <Button asChild variant="accent">
            <Link href="/auth?mode=register">
              Get started <ArrowRight size={15} />
            </Link>
          </Button>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <span className="logo" style={{ fontSize: 13.5 }}>
            <span className="mark mark-accent" style={{ width: 20, height: 20, fontSize: 11 }} aria-hidden="true">
              F
            </span>
            Forge AI · © 2026
          </span>
          <div className="footer-links">
            <a href="#features">Capabilities</a>
            <a href="#faq">FAQ</a>
            <a href="#legal">Privacy</a>
            <a href="#legal">Terms</a>
            <Link href="/auth">Sign in</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
