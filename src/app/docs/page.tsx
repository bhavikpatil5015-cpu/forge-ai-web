import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { DOCS_SECTIONS } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Documentation",
  description:
    "Technical guide to Orivelo Chat, Agent, IDE, Route Engine, E2B Cloud Runtime, Research Engine, and security controls.",
};

export default function DocsPage() {
  return (
    <MarketingPageShell
      eyebrow="DOCUMENTATION"
      title="Built to be understood."
      lead="Practical documentation covering every major engine, environment requirement, and safety boundary inside Orivelo AI."
    >
      <div className="orv-prose">
        {DOCS_SECTIONS.map((sec) => (
          <section key={sec.id} id={sec.id}>
            <h2>{sec.title}</h2>
            <p>{sec.body}</p>
            {sec.code && (
              <pre>
                <code>{sec.code}</code>
              </pre>
            )}
          </section>
        ))}
      </div>
    </MarketingPageShell>
  );
}
