import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";

export const metadata: Metadata = {
  title: "How It Works",
  description:
    "See how Orivelo Route Engine, Chat, Agent, IDE, CodeGraph, Self-Healing Engine, and E2B Cloud Runtime execute together.",
};

const PIPELINE = [
  {
    step: "01",
    title: "Analyze & Detect Intent",
    body: "The deterministic Orivelo Route Engine classifies language (English, Hindi, Hinglish, Gujarati), task category, complexity, and whether external research or cloud execution is needed — with zero extra LLM calls.",
  },
  {
    step: "02",
    title: "Inject Live System Awareness",
    body: "Each request receives accurate current date, time, weekday, user timezone, active project summary, and verified availability of IDE, E2B Cloud Runtime, and Research Engine.",
  },
  {
    step: "03",
    title: "Plan & Index Context",
    body: "CodeGraph ranks relevant workspace files and dependencies within tight byte budgets so responses stay fast, accurate, and token-efficient.",
  },
  {
    step: "04",
    title: "Build, Execute & Test",
    body: "For development tasks, Orivelo Agent creates files, installs dependencies, runs builds and tests inside E2B Linux containers (when configured), and syncs changes bidirectionally to Orivelo IDE without overwriting unsaved drafts.",
  },
  {
    step: "05",
    title: "Self-Heal with Bounds",
    body: "When a build or test fails, the Self-Healing Engine classifies the error, fingerprints it to prevent infinite retry loops, creates safety checkpoints, and applies targeted repairs.",
  },
  {
    step: "06",
    title: "Verify & Preview in Chat",
    body: "Outputs, terminal logs, build/test reports, and live HTTPS preview URLs appear directly inside Chat — with an optional “Open in IDE” button when you want deeper editing.",
  },
];

export default function HowItWorksPage() {
  return (
    <MarketingPageShell
      eyebrow="HOW IT WORKS"
      title="Complexity stays inside. Clarity stays with you."
      lead="Every prompt flows through a transparent, sequential execution lifecycle designed for speed, safety, and honest reporting."
    >
      <div className="orv-card-grid-2">
        {PIPELINE.map((item) => (
          <article key={item.step} className="orv-info-card">
            <span className="orv-eco-cat">Step {item.step}</span>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </article>
        ))}
      </div>
    </MarketingPageShell>
  );
}
