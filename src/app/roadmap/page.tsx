import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { ROADMAP_PHASES } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Roadmap",
  description:
    "Honest development roadmap showing completed Orivelo AI phases and upcoming capabilities.",
};

export default function RoadmapPage() {
  return (
    <MarketingPageShell
      eyebrow="ROADMAP"
      title="Where we are, and what comes next."
      lead="Completed milestones reflect code shipped in this repository. Upcoming items are clearly separated until implemented and verified."
    >
      <div className="orv-card-grid-2">
        {ROADMAP_PHASES.map((item) => (
          <article key={item.phase} className="orv-info-card">
            <div className="orv-eco-top">
              <span className="orv-eco-cat">{item.phase}</span>
              <span className={`orv-status-badge is-${item.status}`}>
                {item.label}
              </span>
            </div>
            <h3>{item.title}</h3>
            <ul>
              {item.items.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </MarketingPageShell>
  );
}
