import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: "About",
  description: `Learn about ${BRAND.name}, its mission, architecture principles, and commitment to honest AI engineering.`,
};

export default function AboutPage() {
  return (
    <MarketingPageShell
      eyebrow="ABOUT ORIVELO AI"
      title="A disciplined workspace for people who build seriously."
      lead="Orivelo AI unifies conversational intelligence, autonomous execution, an integrated web IDE, and real cloud runtime tooling behind one calm, monochrome interface."
    >
      <div className="orv-prose">
        <section>
          <h2>Our Mission</h2>
          <p>
            Modern AI tools scatter reasoning, code, terminal logs, and previews
            across disconnected tabs. Orivelo AI brings them together on a single
            surface so you can move from an idea to a working, tested application
            without unnecessary context switching.
          </p>
        </section>

        <section>
          <h2>Brand Identity</h2>
          <p>
            <strong>{BRAND.tagline}</strong> We pair refined monochrome restraint
            with engineering honesty: every button, badge, and status indicator
            reflects real runtime state rather than simulated animations or vague
            promises.
          </p>
        </section>

        <section>
          <h2>Core Principles</h2>
          <ul>
            <li>
              <strong>Truth over theater:</strong> Unconfigured runtimes and
              unavailable tools are clearly labeled offline. Never fake builds,
              tests, or connection states.
            </li>
            <li>
              <strong>Local-first ownership:</strong> IDE projects stay
              browser-local by default with checkpoints, diffs, and ZIP export.
            </li>
            <li>
              <strong>One AI provider, clearly routed:</strong> Kado is the sole
              AI provider, routed deterministically by the Orivelo Route Engine
              with strict free-only enforcement.
            </li>
            <li>
              <strong>Multilingual by default:</strong> Built for English, Hindi,
              Hinglish, and Gujarati — including short messages and everyday typos.
            </li>
            <li>
              <strong>Safety &amp; approvals:</strong> Destructive shell commands
              and file deletions always require explicit user confirmation.
            </li>
          </ul>
        </section>
      </div>
    </MarketingPageShell>
  );
}
