import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { LandingHeader } from "@/components/landing-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import "@/app/landing.css";

export function MarketingPageShell({
  eyebrow,
  title,
  lead,
  updatedAt,
  children,
  showCta = true,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  updatedAt?: string;
  children: React.ReactNode;
  showCta?: boolean;
}) {
  return (
    <div className="orv-page orv-subpage">
      <LandingHeader />
      <main id="main-content" className="orv-subpage-main">
        <header className="orv-subpage-hero">
          <div className="orv-container">
            <span className="orv-eyebrow">{eyebrow}</span>
            <h1 className="orv-subpage-title">{title}</h1>
            <p className="orv-subpage-lead">{lead}</p>
            {updatedAt && (
              <p className="orv-subpage-updated">Last updated: {updatedAt}</p>
            )}
          </div>
        </header>

        <div className="orv-container orv-subpage-body">{children}</div>

        {showCta && (
          <section className="orv-subpage-cta" aria-label="Get started">
            <div className="orv-container orv-subpage-cta-inner">
              <div>
                <span className="orv-eyebrow">START BUILDING</span>
                <h2>Intelligence Without Boundaries.</h2>
              </div>
              <div className="orv-subpage-cta-actions">
                <Link
                  href="/auth?mode=register"
                  className="orv-btn orv-btn-primary orv-btn-lg"
                >
                  <span>Get Started</span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
                <Link href="/auth" className="orv-btn orv-btn-outline orv-btn-lg">
                  <span>Sign In</span>
                </Link>
              </div>
            </div>
          </section>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
