import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Data Retention & Deletion Policy",
  description: `How long ${BRAND.name} retains cloud records, local browser storage, Linux engine caches, and how to export or delete your data.`,
};

export default function DataRetentionPage() {
  return (
    <MarketingPageShell
      eyebrow="LEGAL · DATA RETENTION"
      title="Data Retention & Deletion Policy"
      lead="Exact retention behavior across cloud storage, browser-local IDE data, and temporary runtime caches."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. Cloud Account &amp; Workspace Data</h2>
          <p>
            Conversations, preferences, uploaded private UTF-8 attachments (up to
            64 KiB each), tasks, and runtime session records stored in Supabase
            remain until you delete individual items or delete your account in{" "}
            <strong>Settings → Data &amp; Privacy</strong>. Account deletion
            requires typing <code>DELETE</code> to prevent accidental loss.
          </p>
        </section>

        <section>
          <h2>2. Browser-Local IDE &amp; Linux Engine Data</h2>
          <ul>
            <li>
              IDE projects, drafts, tabs, checkpoints, and preferences live in
              your browser&apos;s <code>localStorage</code> and IndexedDB/OPFS
              until you remove them or clear browser site data.
            </li>
            <li>
              The Orivelo Linux Engine stores bounded UTF-8{" "}
              <code>/workspace</code> snapshots, package recipes, and cached
              public package artifacts locally in your browser (64 MiB cache
              ceiling). Temporary compressed downloads are removed from guest
              memory after installation.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Export &amp; Portability</h2>
          <p>
            You can export cloud conversations, projects, and attachment text as
            JSON from <strong>Settings → Data &amp; Privacy → Export JSON</strong>,
            and export any IDE project as a ZIP archive directly inside the IDE.
          </p>
        </section>

        <section>
          <h2>4. Operational Telemetry &amp; Regulatory Review</h2>
          <p>
            Aggregated route latency/status counters exclude raw prompts, code,
            and personal identifiers. Formal statutory retention schedules under
            India&apos;s DPDP Act 2023 and the EU/UK GDPR are flagged as{" "}
            <em>pending legal review</em>.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
