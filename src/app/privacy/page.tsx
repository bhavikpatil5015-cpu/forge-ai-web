import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `How ${BRAND.name} handles account data, AI inference requests, browser-local IDE storage, cloud runtimes, and retention.`,
};

export default function PrivacyPage() {
  return (
    <MarketingPageShell
      eyebrow="LEGAL · PRIVACY"
      title="Privacy Policy"
      lead="Clear, accurate information about what data Orivelo AI stores, which third-party services process requests, and how you control your data."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. Information Stored</h2>
          <ul>
            <li>
              <strong>Account &amp; authentication data:</strong> Email address,
              user ID, and session tokens managed through Supabase Auth.
            </li>
            <li>
              <strong>Workspace data:</strong> Conversations, tasks, preferences,
              saved artifacts, and uploaded private attachments stored in Supabase
              PostgreSQL/Storage scoped to your user ID via Row-Level Security (RLS).
            </li>
            <li>
              <strong>Browser-local IDE projects:</strong> Multi-file projects,
              drafts, checkpoints, and editor preferences are stored locally in your
              browser (<code>localStorage</code>, IndexedDB, or OPFS when supported)
              by default.
            </li>
            <li>
              <strong>Operational telemetry:</strong> Aggregated route model
              success/latency counters (no raw prompts, source code, or personal
              identifiers are stored in route telemetry).
            </li>
          </ul>
        </section>

        <section>
          <h2>2. AI Inference &amp; Third-Party Services</h2>
          <ul>
            <li>
              <strong>Kado (AI provider):</strong> Prompts and bounded conversation
              context are sent over HTTPS to Kado for inference. Orivelo sends a
              pseudonymous SHA-256 hash identifier instead of your raw email, name,
              or IP address.
            </li>
            <li>
              <strong>E2B Cloud Runtime (when configured):</strong> When server
              <code>E2B_API_KEY</code> is configured and you trigger cloud code
              execution, workspace files and commands execute inside ephemeral E2B
              Linux sandboxes subject to idle shutdown and expiry limits.
            </li>
            <li>
              <strong>Tavily / Browser Run (when configured):</strong> Only explicit
              public research queries are sent for read-only web lookup. Queries
              containing sensitive credential patterns are blocked beforehand.
            </li>
            <li>
              <strong>Cloudflare Workers:</strong> Hosts the web application and
              API endpoints with private, non-cacheable headers on authenticated
              responses.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Retention, Export &amp; Deletion</h2>
          <p>
            Cloud workspace data persists until you delete individual
            conversations, projects, or your entire account inside Settings.
            Browser-local IDE projects remain on your device until deleted in the
            IDE or by clearing browser site data. Ephemeral E2B sandboxes shut down
            automatically after idle or session time limits.
          </p>
        </section>

        <section>
          <h2>4. What We Do Not Do</h2>
          <p>
            Orivelo AI does not sell personal data, run third-party advertising
            trackers, or silently route prompts to unauthorized AI providers.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
