import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Acceptable Use Policy",
  description: `Rules for safe, responsible use of ${BRAND.name}, browser-local Linux execution, optional cloud runtimes, and research tools.`,
};

export default function AcceptableUsePage() {
  return (
    <MarketingPageShell
      eyebrow="LEGAL · ACCEPTABLE USE"
      title="Acceptable Use Policy"
      lead="Standards that keep Orivelo AI safe, reliable, and available for legitimate software development and research."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. Prohibited Activities</h2>
          <ul>
            <li>
              Do not use {BRAND.name} to distribute malware, run denial-of-service
              attacks, scan unauthorized networks, or attempt unauthorized access
              to third-party systems.
            </li>
            <li>
              Do not bypass authentication, Row-Level Security (RLS), origin
              checks, rate limits, host allowlists, or destructive-command approval
              guards.
            </li>
            <li>
              Do not attempt to use the authenticated Linux HTTPS relay as an
              unrestricted proxy or to reach private, loopback, or metadata IP
              addresses.
            </li>
            <li>
              Do not upload illegal content, stolen credentials, private keys, or
              regulated personal data without authorization.
            </li>
          </ul>
        </section>

        <section>
          <h2>2. Runtime &amp; Resource Responsibility</h2>
          <p>
            Browser-local execution (QuickJS WebAssembly and v86 Linux with
            opt-in Alpine userspace) runs inside your own browser within bounded
            memory and transfer limits. Optional cloud sandboxes (when configured)
            remain subject to account quotas, timeouts, and automatic cleanup.
          </p>
        </section>

        <section>
          <h2>3. Enforcement</h2>
          <p>
            Requests violating allowlists, payload limits, or rate limits are
            automatically rejected. Repeated abuse may result in temporary rate
            limiting or account suspension. Formal notice and appeal procedures
            are marked <em>pending legal review</em>.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
