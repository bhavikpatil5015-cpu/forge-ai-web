import Link from "next/link";
import {
  ArrowRight,
  Bot,
  BrainCircuit,
  Code2,
  Eye,
  FileArchive,
  GitCommitHorizontal,
  Layers,
  Lock,
  MessageSquare,
  ShieldCheck,
  Terminal,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LandingHeader } from "@/components/landing-header";
import { LandingPreview } from "@/components/landing-preview";

const capabilities = [
  {
    icon: Code2,
    title: "Code Studio editor",
    text: "CodeMirror 6 editor with syntax highlighting, file explorer, search & replace, code folding, multi-file tabs, and ZIP import/export.",
    badge: "Available",
    tone: "pill-success",
  },
  {
    icon: GitCommitHorizontal,
    title: "Diffs & checkpoints",
    text: "Snapshot projects before changes, compare line-by-line diffs against any checkpoint, and roll back cleanly with a safety snapshot.",
    badge: "Available",
    tone: "pill-success",
  },
  {
    icon: Terminal,
    title: "Browser-local QuickJS",
    text: "Execute synchronous standalone JavaScript scripts and tests inside an isolated WebAssembly worker with stdout/stderr and exit codes.",
    badge: "Local only",
    tone: "pill-accent",
  },
  {
    icon: Eye,
    title: "Sandboxed preview",
    text: "Preview HTML, CSS, and constrained synchronous JS across desktop, tablet, and mobile viewports with zero external navigation.",
    badge: "Available",
    tone: "pill-success",
  },
  {
    icon: MessageSquare,
    title: "Assistant & Agent",
    text: "Streaming conversations with Markdown, tables, and copyable code blocks—plus structured Agent planning separated from tool execution.",
    badge: "Text runtime",
    tone: "pill-accent",
  },
  {
    icon: Lock,
    title: "Verified cloud sync",
    text: "Supabase authentication, per-user row-level security, private 64 KiB text attachments, JSON export, and full account deletion.",
    badge: "Available",
    tone: "pill-success",
  },
];

const faqs = [
  {
    q: "What development features work right now in Forge AI Web?",
    a: "You can edit multi-file projects in Code Studio (CodeMirror 6), import/export ZIP archives, search code, compare diffs, save and restore checkpoints, run static Cortex checks, preview HTML/CSS in a sandboxed iframe, and execute synchronous JavaScript in a browser-local QuickJS worker.",
  },
  {
    q: "Is there a remote shell, Node.js, or package installation runtime?",
    a: "No. Forge AI Web does not run a remote container, shell, npm/pnpm, or Python server yet. QuickJS runs strictly inside your browser without filesystem, Node APIs, or network access, and the UI reports those limits explicitly.",
  },
  {
    q: "How are AI responses generated?",
    a: "Assistant and Agent inference runs exclusively on the server using the configured provider runtime (such as Kado Managed Free). Browser clients never receive API keys, and Forge displays explicit errors when a runtime is unavailable or rate-limited.",
  },
  {
    q: "Where is my data stored and can I remove it?",
    a: "Workspace conversations, tasks, preferences, and attachments are scoped to your authenticated user ID via Supabase row-level security. Code Studio projects are browser-local by default with optional reviewed cloud sync. You can export data or delete your account from Settings.",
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
            <span>AI Development Workspace · Web Edition</span>
          </div>
          <h1 className="hero-enter">
            Build, inspect, and plan software in one calm workspace.
          </h1>
          <p className="hero-sub hero-enter">
            Forge AI combines a focused Assistant and structured Agent with Code
            Studio, diffs, checkpoints, sandboxed previews, and static Cortex
            analysis—without fake execution or clutter.
          </p>
          <div className="hero-actions hero-enter-delay">
            <Button asChild variant="accent">
              <Link href="/auth?mode=register">
                Get started free <ArrowRight size={15} />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/workspace">Open workspace</Link>
            </Button>
          </div>
          <p className="hero-meta hero-enter-delay">
            Verified email or Google sign-in · Browser-local Code Studio · No credit card required
          </p>

          <LandingPreview />
        </section>

        <section className="section container" id="features">
          <div className="section-header">
            <span className="eyebrow">Real capabilities</span>
            <h2>Built for engineering workflows. Honest about limits.</h2>
            <p className="section-lead">
              Every workspace panel maps to implemented editing, storage,
              analysis, or browser-sandbox logic. Unsupported backends are
              clearly labeled instead of simulated.
            </p>
          </div>
          <div className="grid-3">
            {capabilities.map(({ icon: Icon, title, text, badge, tone }) => (
              <div className="card feature-card" key={title}>
                <div className="feature-card-head">
                  <div className="feature-icon" aria-hidden="true">
                    <Icon size={17} />
                  </div>
                  <span className={`pill ${tone}`}>{badge}</span>
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="section container" id="studio">
          <div className="section-header">
            <span className="eyebrow">Development &amp; debugging</span>
            <h2>From prototype to reviewed checkpoint.</h2>
          </div>
          <div className="grid-2">
            <div className="card split-card">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="feature-icon" aria-hidden="true">
                  <FileArchive size={17} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>Web &amp; app workspace</h3>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Code Studio · browser-local by default
                  </span>
                </div>
              </div>
              <ul>
                <li>Multi-file explorer with folder tree, filtering, rename, and delete</li>
                <li>CodeMirror 6 editor with syntax highlighting, folding, and find/replace</li>
                <li>Validated ZIP archive import and one-click project ZIP export</li>
                <li>Responsive sandboxed preview for HTML, CSS, and sync JS</li>
              </ul>
            </div>
            <div className="card split-card">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="feature-icon" aria-hidden="true">
                  <Bot size={17} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>Debugging &amp; planning</h3>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    QuickJS · Agent · Dev Team
                  </span>
                </div>
              </div>
              <ul>
                <li>Run standalone synchronous JS scripts with stdout, stderr, and exit codes</li>
                <li>Snapshot diffs before applying reviewed fixes with rollback safety</li>
                <li>Pair Agent planning with 7-role Dev Team briefs and Research notes</li>
                <li>Manual approval required for saved sequential text workflows</li>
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
              <h2>Static project intelligence today. Deeper memory later.</h2>
              <p className="section-lead" style={{ marginBottom: 16 }}>
                Inside Code Studio, Cortex inspects your files locally to report
                detected languages, dependencies, entry points, token estimates,
                and static risk findings. Automated cross-project memory graphs
                remain on the roadmap.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <span className="pill pill-success">Static analysis · Available</span>
                <span className="pill">Memory graph · Upcoming</span>
              </div>
            </div>
            <div className="cortex-pillars">
              <div className="cortex-pillar">
                <Layers size={15} style={{ color: "var(--accent)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Architecture &amp; dependencies</strong>
                  <span className="muted">Available in Code Studio: inspects imports, scripts, and file layout.</span>
                </div>
              </div>
              <div className="cortex-pillar">
                <Workflow size={15} style={{ color: "var(--accent)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Scoped context controls</strong>
                  <span className="muted">Available now: toggle thread history sharing and attach TXT/MD/CSV files.</span>
                </div>
              </div>
              <div className="cortex-pillar">
                <ShieldCheck size={15} style={{ color: "var(--muted)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Remote execution &amp; memory graph</strong>
                  <span className="muted">Upcoming: requires approved sandbox and storage infrastructure.</span>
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
                Forge AI Web is provided as a development workspace preview with
                browser-local Code Studio execution and text-only server AI
                runtimes. Do not rely on AI output without independent review,
                and never upload confidential secrets or binaries.
              </p>
            </div>
          </div>
        </section>

        <section className="cta-section container">
          <span className="eyebrow">Ready to build</span>
          <h2>Open your Forge workspace.</h2>
          <p className="section-lead" style={{ margin: "0 auto 24px" }}>
            Sign in with a verified email or Google account to sync threads and launch Code Studio.
          </p>
          <div className="hero-actions">
            <Button asChild variant="accent">
              <Link href="/auth?mode=register">
                Create free account <ArrowRight size={15} />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/auth">Sign in</Link>
            </Button>
          </div>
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
            <a href="#studio">Code Studio</a>
            <a href="#cortex">Cortex</a>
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
