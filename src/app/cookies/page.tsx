import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Cookie Policy",
  description: `How ${BRAND.name} uses essential authentication cookies and browser-local storage with zero advertising trackers.`,
};

export default function CookiesPage() {
  return (
    <MarketingPageShell
      eyebrow="LEGAL · COOKIES"
      title="Cookie Policy"
      lead="Orivelo AI uses strictly functional storage required for sign-in sessions and local workspace state — zero ad trackers or cross-site marketing cookies."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. Essential Authentication Cookies</h2>
          <p>
            When you sign in through Supabase Auth, strictly necessary HTTP
            cookies maintain your authenticated session across page loads and API
            requests. Blocking these cookies will prevent sign-in from working.
          </p>
        </section>

        <section>
          <h2>2. Browser-Local Storage</h2>
          <p>
            To keep the workspace fast, offline-resilient, and responsive, Orivelo
            uses browser storage (<code>localStorage</code>, IndexedDB, and OPFS
            where supported) for:
          </p>
          <ul>
            <li>IDE projects, file drafts, open tabs, cursor state, and checkpoints</li>
            <li>Model selection preferences (scoped per user ID)</li>
            <li>Active session restoration metadata and theme settings</li>
            <li>Explicit “Open in IDE” handoff targets</li>
          </ul>
        </section>

        <section>
          <h2>3. No Advertising or Tracking Cookies</h2>
          <p>
            We do not embed third-party ad networks, behavioral profiling pixels,
            or cross-site tracking cookies.
          </p>
        </section>

        <section>
          <h2>4. Managing Storage</h2>
          <p>
            You can clear browser storage and cookies anytime via your browser
            settings. Remember to export any local-only IDE projects as a ZIP
            archive before clearing site data.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
