import Link from "next/link";
import {
  ArrowRight,
  Bot,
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
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";

const capabilities = [
  {
    icon: Code2,
    title: "Code Studio editor",
    text: "CodeMirror 6 with syntax highlighting, folding, search, multi-file tabs, and ZIP import/export.",
    badge: "Available",
    tone: "pill-success",
  },
  {
    icon: GitCommitHorizontal,
    title: "Diffs and checkpoints",
    text: "Snapshot projects before edits, inspect line-by-line diffs, and roll back with a safety copy.",
    badge: "Available",
    tone: "pill-success",
  },
  {
    icon: Terminal,
    title: "Browser-local QuickJS",
    text: "Run synchronous JavaScript scripts inside an isolated WebAssembly worker with exit codes.",
    badge: "Local only",
    tone: "pill-accent",
  },
  {
    icon: Eye,
    title: "Sandboxed preview",
    text: "Preview HTML, CSS, and sync JS across desktop, tablet, and mobile viewports.",
    badge: "Available",
    tone: "pill-success",
  },
  {
    icon: MessageSquare,
    title: "Automatic routing",
    text: "Routes prompts between Assistant, Agent, and Dev Plan automatically across English, Hindi, and Hinglish.",
    badge: "Text runtime",
    tone: "pill-accent",
  },
  {
    icon: Lock,
    title: "Verified cloud sync",
    text: "Supabase auth, row-level security, private 64 KiB text attachments, export, and account deletion.",
    badge: "Available",
    tone: "pill-success",
  },
];

const faqs = [
  {
    q: "What works right now in Orivelo AI?",
    a: "Edit multi-file projects in Orivelo Studio (CodeMirror 6), import and export ZIP archives, search code, compare diffs, save and restore checkpoints, run static Cortex checks, preview HTML and CSS in a sandboxed iframe, and execute synchronous JavaScript in a browser-local QuickJS worker.",
  },
  {
    q: "Is there a remote shell, Node.js, or package installation runtime?",
    a: "No. Orivelo AI does not run a remote container, shell, npm/pnpm, or Python server yet. QuickJS runs strictly inside your browser without filesystem, Node APIs, or network access, and the interface states those limits directly.",
  },
  {
    q: "How are AI responses generated and routed?",
    a: "Inference runs exclusively on the server using OpenRouter in free-only mode by default (with verified :free model discovery and a searchable model selector in the workspace). A deterministic Auto router classifies prompts before sending, and never silently falls back to paid models or routes autonomous coding loops through restricted providers.",
  },
  {
    q: "Where is my data stored and can I remove it?",
    a: "Conversations, tasks, preferences, and attachments are scoped to your authenticated user ID via Supabase row-level security. Code Studio projects are browser-local by default with optional reviewed cloud sync. Export or delete your account from Settings.",
  },
];

export default function Home() {
  return (
    <>
      <LandingHeader />
      <main className="landing-main">
        <div className="hero-backdrop">
          <div className="hero-ambient" aria-hidden="true" />
          <div className="hero-grid-lines" aria-hidden="true" />
          <section className="hero container">
            <div className="hero-stage">
              <div className="hero-copy hero-enter">
                <h1>{BRAND.tagline}</h1>
                <p className="hero-sub">
                  {BRAND.name} pairs automatic {BRAND.products.chat} and{" "}
                  {BRAND.products.agent} routing with {BRAND.products.studio},
                  diffs, checkpoints, and local QuickJS execution.
                </p>
                <div className="hero-actions">
                  <Button asChild variant="accent">
                    <Link href="/auth?mode=register">
                      Get started <ArrowRight size={15} />
                    </Link>
                  </Button>
                  <Button asChild variant="outline">
                    <Link href="/workspace">Open workspace</Link>
                  </Button>
                </div>
                <p className="hero-meta">
                  Verified email or Google sign-in, browser-local Code Studio, no card required.
                </p>
              </div>

              <LandingPreview />
            </div>
          </section>
        </div>

        <section className="section container" id="features">
          <div className="section-header">
            <h2>Every panel maps to working code.</h2>
            <p className="section-lead">
              No simulated terminals, invented metrics, or hidden execution.
              Unsupported backends are labeled directly.
            </p>
          </div>
          <div className="cap-table">
            {capabilities.map(({ icon: Icon, title, text, badge, tone }) => (
              <div className="cap-row" key={title}>
                <div className="cap-row-main">
                  <Icon size={17} className="cap-icon" aria-hidden="true" />
                  <div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                </div>
                <span className={`pill ${tone}`}>{badge}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="section container" id="studio">
          <div className="section-header">
            <h2>From prototype to reviewed checkpoint.</h2>
          </div>
          <div className="grid-2" style={{ gap: 36 }}>
            <div className="split-well">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <FileArchive size={17} aria-hidden="true" />
                <div>
                  <h3>Web and app workspace</h3>
                  <span className="muted" style={{ fontSize: 13 }}>
                    Code Studio, browser-local by default
                  </span>
                </div>
              </div>
              <ul>
                <li>Multi-file explorer with filtering, rename, and delete</li>
                <li>CodeMirror 6 editor with syntax highlighting and find/replace</li>
                <li>Validated ZIP import and one-click project export</li>
                <li>Responsive sandboxed preview for HTML, CSS, and sync JS</li>
              </ul>
            </div>
            <div className="split-well">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Bot size={17} aria-hidden="true" />
                <div>
                  <h3>Debugging and planning</h3>
                  <span className="muted" style={{ fontSize: 13 }}>
                    QuickJS, Agent, and Dev Team
                  </span>
                </div>
              </div>
              <ul>
                <li>Run standalone synchronous JS with stdout, stderr, and exit codes</li>
                <li>Compare diffs before applying reviewed fixes with rollback</li>
                <li>Pair Agent planning with 7-role Dev Team briefs and notes</li>
                <li>Manual confirmation required for saved sequential workflows</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="section container" id="cortex">
          <div className="cortex-grid">
            <div>
              <h2>Static intelligence today. Deeper memory later.</h2>
              <p className="section-lead" style={{ marginBottom: 16 }}>
                Cortex inspects your Code Studio files locally to report
                languages, dependencies, entry points, token estimates, and
                static risk findings. It also drives deterministic Auto routing.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <span className="pill pill-success">Static checks available</span>
                <span className="pill">Memory graph upcoming</span>
              </div>
            </div>
            <div className="cortex-pillars">
              <div className="cortex-pillar">
                <Layers size={15} style={{ marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Architecture and dependencies</strong>
                  <span className="muted">Inspects imports, scripts, and file layout inside Code Studio.</span>
                </div>
              </div>
              <div className="cortex-pillar">
                <Workflow size={15} style={{ marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Scoped context controls</strong>
                  <span className="muted">Toggle thread history sharing and attach TXT, MD, or CSV files.</span>
                </div>
              </div>
              <div className="cortex-pillar">
                <ShieldCheck size={15} style={{ color: "var(--color-muted)", marginTop: 2, flex: "none" }} />
                <div>
                  <strong style={{ display: "block" }}>Remote execution and memory graph</strong>
                  <span className="muted">Upcoming; requires approved sandbox and storage infrastructure.</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section container" id="faq">
          <div className="section-header">
            <h2>Questions and limits.</h2>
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
          <div className="legal-grid">
            <div>
              <h3>Privacy summary</h3>
              <p>
                Your conversations, tasks, and attachments are protected by
                per-user row-level security. When Kado Managed Free is enabled,
                prompts and selected excerpts are sent to Kado using a
                pseudonymous identifier. Export or delete your account anytime
                inside Settings.
              </p>
            </div>
            <div>
              <h3>Terms summary</h3>
              <p>
                {BRAND.name} Web is a development workspace preview with
                browser-local {BRAND.products.studio} execution and text-only
                server AI runtimes. Do not rely on AI output without independent
                review, and never upload confidential secrets or binaries.
              </p>
            </div>
          </div>
        </section>

        <section className="cta-section container">
          <div>
            <h2>Open your {BRAND.shortName} workspace.</h2>
            <p className="section-lead">
              Sign in with a verified email or Google account to sync threads and launch Code Studio.
            </p>
          </div>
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
          <span className="logo" style={{ fontSize: 14 }}>
            <OriveloLogo size={20} />
            {BRAND.name} {BRAND.year}
          </span>
          <div className="footer-links">
            <a href="#features">Capabilities</a>
            <a href="#studio">{BRAND.products.studio}</a>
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
