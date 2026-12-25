import Link from "next/link";
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";
import { FOOTER_COLUMNS } from "@/lib/site-content";

export function SiteFooter() {
  return (
    <footer className="orv-footer orv-footer-full">
      <div className="orv-container">
        <div className="orv-footer-grid">
          <div className="orv-footer-about">
            <Link href="/" className="orv-footer-brand">
              <OriveloLogo size={20} />
              <span>{BRAND.name}</span>
            </Link>
            <p className="orv-footer-tagline">{BRAND.tagline}</p>
            <p className="orv-footer-note">
              Powered solely by Kado · Built with transparent architecture and honest runtime boundaries.
            </p>
          </div>

          {FOOTER_COLUMNS.map((col) => (
            <nav
              key={col.heading}
              className="orv-footer-col"
              aria-label={`${col.heading} links`}
            >
              <h3>{col.heading}</h3>
              <ul>
                {col.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="orv-footer-bottom">
          <span>
            {BRAND.name} &copy; {BRAND.year}
          </span>
          <div className="orv-footer-bottom-links">
            <Link href="/auth">Sign In</Link>
            <Link href="/auth?mode=register">Get Started</Link>
            <Link href="/workspace">Launch Workspace</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
