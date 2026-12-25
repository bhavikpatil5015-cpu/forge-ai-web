import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Security & Data Protection",
  description: `Technical security controls implemented in ${BRAND.name} — RLS, sandbox isolation, secret redaction, and approval guards.`,
};

export default function SecurityPage() {
  return (
    <MarketingPageShell
      eyebrow="SECURITY & DATA PROTECTION"
      title="Engineered with explicit boundaries."
      lead="An honest overview of the technical safeguards implemented in this codebase — with no fabricated compliance certifications."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. Authentication &amp; Row-Level Security</h2>
          <p>
            Every user record, conversation, uploaded file, and cloud artifact in
            Supabase is protected by PostgreSQL Row-Level Security (RLS) scoped to
            the authenticated <code>auth.uid()</code>. Privileged cloud sandbox
            coordination RPCs are restricted to <code>service_role</code> only and
            revoked from <code>public</code>, <code>anon</code>, and{" "}
            <code>authenticated</code> roles.
          </p>
        </section>

        <section>
          <h2>2. Server-Only Secrets &amp; Pseudonymous Inference</h2>
          <ul>
            <li>
              <code>KADO_API_KEY</code>, <code>E2B_API_KEY</code>, and{" "}
              <code>TAVILY_API_KEY</code> remain strictly server-side and are never
              exposed to browser bundles or API responses.
            </li>
            <li>
              Requests sent to Kado use a pseudonymous SHA-256 user identifier
              instead of your raw email or IP address.
            </li>
            <li>
              Runtime logs and untrusted tool outputs pass through regex redaction
              to mask common bearer tokens and API key patterns.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Execution Isolation &amp; Approval Guards</h2>
          <ul>
            <li>
              <strong>Local QuickJS:</strong> Synchronous JavaScript executes in an
              isolated WebAssembly worker with no filesystem, Node APIs, or network
              access.
            </li>
            <li>
              <strong>E2B Cloud Runtime:</strong> Runs inside isolated Linux
              containers with strict path validation, preview origin validation
              (HTTPS <code>*.e2b.app</code> / <code>*.e2b.dev</code>), and budget
              caps.
            </li>
            <li>
              <strong>Destructive command protection:</strong> File deletions and
              high-risk shell commands (such as <code>rm -rf</code>,{" "}
              <code>git reset --hard</code>, <code>git push --force</code>,{" "}
              <code>DROP TABLE</code>, or <code>sudo</code>) require explicit user
              approval before execution.
            </li>
          </ul>
        </section>

        <section>
          <h2>4. Certifications Disclaimer</h2>
          <p>
            Orivelo AI does <strong>not</strong> hold SOC 2, ISO 27001, HIPAA, or
            other formal third-party compliance certifications.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
