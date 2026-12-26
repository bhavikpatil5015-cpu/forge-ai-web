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
            the authenticated <code>auth.uid()</code>. Privileged server
            coordination RPCs are restricted to <code>service_role</code> only and
            revoked from <code>public</code>, <code>anon</code>, and{" "}
            <code>authenticated</code> roles.
          </p>
        </section>

        <section>
          <h2>2. Server-Only Secrets &amp; Pseudonymous Inference</h2>
          <ul>
            <li>
              <code>KADO_API_KEY</code> and <code>TAVILY_API_KEY</code> remain
              strictly server-side and are never exposed to browser bundles or API
              responses.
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
          <h2>3. Execution Isolation, Relay &amp; Approval Guards</h2>
          <ul>
            <li>
              <strong>Local QuickJS:</strong> Synchronous JavaScript executes in an
              isolated WebAssembly worker with no filesystem, Node APIs, or network
              access.
            </li>
            <li>
              <strong>Orivelo Linux Engine (v86 WASM):</strong> Runs in-browser
              with an opt-in Alpine x86 userspace verified via SHA-256 and signed
              APK indexes. The authenticated same-origin HTTPS relay enforces an
              explicit host allowlist, HTTPS port 443, manual redirect
              re-validation, SSRF/IP-literal blocking, 8 MiB response ceiling, and
              per-user rate limiting.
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
          <h2>4. Responsible Disclosure &amp; Certifications</h2>
          <p>
            If you discover a security vulnerability, please avoid accessing other
            users&apos; data or disrupting service and report it privately to the
            repository maintainers via GitHub Security Advisories (a dedicated
            security contact mailbox is <em>pending legal/ops setup</em>).
          </p>
          <p>
            Orivelo AI does <strong>not</strong> hold SOC 2, ISO 27001, HIPAA, or
            other formal third-party compliance certifications.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
