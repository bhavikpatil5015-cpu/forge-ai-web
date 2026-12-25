import type { Metadata } from "next";
import Link from "next/link";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Contact & Support",
  description: `Support resources, documentation links, and guidance for ${BRAND.name} users.`,
};

export default function ContactPage() {
  return (
    <MarketingPageShell
      eyebrow="CONTACT & SUPPORT"
      title="Help when you need it."
      lead="Use the resources below for workspace troubleshooting, documentation, and account management. We avoid publishing unverified phone numbers or mailing addresses."
    >
      <div className="orv-card-grid-2">
        <article className="orv-info-card">
          <h3>Workspace Account &amp; Data</h3>
          <p>
            Manage your profile, export conversations, sync settings, or delete
            your account directly inside <strong>Settings</strong> after signing
            in to <Link href="/workspace">/workspace</Link>.
          </p>
        </article>

        <article className="orv-info-card">
          <h3>Technical Documentation</h3>
          <p>
            Review architecture details, E2B Cloud Runtime setup, Research Engine
            configuration, and local development commands on our{" "}
            <Link href="/docs">Documentation</Link> page.
          </p>
        </article>

        <article className="orv-info-card">
          <h3>Frequently Asked Questions</h3>
          <p>
            Find straightforward answers on runtime availability, free-only Kado
            routing, Hindi/Hinglish/Gujarati support, and security controls in the{" "}
            <Link href="/faq">FAQ</Link>.
          </p>
        </article>

        <article className="orv-info-card">
          <h3>Security Disclosures</h3>
          <p>
            Review our implemented RLS policies, secret redaction, destructive
            command approval guards, and data handling practices on the{" "}
            <Link href="/security">Security &amp; Data Protection</Link> page.
          </p>
        </article>
      </div>
    </MarketingPageShell>
  );
}
