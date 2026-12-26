import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "AI Usage & Limitations Policy",
  description: `How ${BRAND.name} uses AI models via Kado, limitations of generated code and answers, and user review responsibilities.`,
};

export default function AiPolicyPage() {
  return (
    <MarketingPageShell
      eyebrow="LEGAL · AI POLICY"
      title="AI Usage & Limitations Policy"
      lead="Plain-language disclosures on how AI-generated responses, plans, code, and autonomous tool calls behave inside Orivelo AI."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. AI Provider &amp; Routing</h2>
          <p>
            {BRAND.name} routes inference requests exclusively through{" "}
            <strong>Kado</strong> using the deterministic Orivelo Route Engine.
            We do not silently fall back to undisclosed paid providers.
            Pseudonymous SHA-256 identifiers are sent instead of raw account
            emails or names.
          </p>
        </section>

        <section>
          <h2>2. Limitations &amp; Accuracy</h2>
          <ul>
            <li>
              AI-generated answers, diffs, tests, and architecture plans can be
              incomplete, outdated, or factually wrong.
            </li>
            <li>
              Static checks (CodeGraph / syntax checks) are not equivalent to full
              runtime verification. Always check whether a result says{" "}
              <em>runtime-verified</em> or <em>static only</em>.
            </li>
            <li>
              {BRAND.name} does not provide legal, medical, financial, or formal
              security certification advice.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Human Oversight &amp; Untrusted Content</h2>
          <p>
            Untrusted external text (attachments, web research results, tool
            output) is isolated as data to reduce prompt-injection risk, but no
            automated defense is infallible. Review all generated code, commands,
            and diffs carefully before running them or deploying to production.
            High-risk shell commands require explicit confirmation.
          </p>
        </section>

        <section>
          <h2>4. Sponsored Content Notice</h2>
          <p>
            When using Kado free-tier models, upstream responses may include
            disclosed sponsored content as governed by the provider&apos;s terms.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
