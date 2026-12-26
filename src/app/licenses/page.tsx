import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { BRAND } from "@/lib/brand";
import { LAST_UPDATED } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Third-Party Services & Open-Source Licenses",
  description: `Third-party infrastructure, runtime providers, and core open-source libraries used by ${BRAND.name}.`,
};

export default function LicensesPage() {
  return (
    <MarketingPageShell
      eyebrow="LEGAL · LICENSES & SUBPROCESSORS"
      title="Third-Party Services & Licenses"
      lead="Transparent list of infrastructure providers, AI services, and key open-source software powering Orivelo AI."
      updatedAt={LAST_UPDATED}
      showCta={false}
    >
      <div className="orv-prose">
        <section>
          <h2>1. Infrastructure &amp; Service Providers</h2>
          <ul>
            <li>
              <strong>Cloudflare Workers:</strong> Web hosting, edge routing, and
              static asset delivery (including optional Browser Run when enabled).
            </li>
            <li>
              <strong>Supabase:</strong> Authentication, PostgreSQL database with
              Row-Level Security, and private attachment storage.
            </li>
            <li>
              <strong>Kado:</strong> Sole AI inference provider.
            </li>
            <li>
              <strong>Tavily (optional, server-configured):</strong> Read-only web
              search when <code>TAVILY_API_KEY</code> is configured.
            </li>
            <li>
              <strong>Daytona (optional, server-configured):</strong> Cloud Linux
              sandbox fallback when <code>DAYTONA_API_KEY</code> is configured.
            </li>
            <li>
              <strong>Alpine Linux CDN (opt-in):</strong> Public signed{" "}
              <code>x86</code> minirootfs and APK packages fetched only on
              explicit user command through the authenticated allowlisted relay.
            </li>
          </ul>
        </section>

        <section>
          <h2>2. Key Open-Source Software</h2>
          <ul>
            <li>
              <strong>Next.js &amp; React</strong> — Application framework and UI
              rendering (MIT License).
            </li>
            <li>
              <strong>Monaco Editor</strong> — Browser code editor (MIT License).
            </li>
            <li>
              <strong>xterm.js</strong> — Browser terminal emulator (MIT License).
            </li>
            <li>
              <strong>v86 &amp; Buildroot Linux</strong> — Browser-native x86
              virtualization and default offline kernel (BSD-2-Clause / GPLv2
              respectively).
            </li>
            <li>
              <strong>QuickJS / quickjs-emscripten</strong> — Sandboxed JS
              WebAssembly execution (MIT License).
            </li>
            <li>
              <strong>Tree-sitter (web-tree-sitter)</strong> — CodeGraph AST
              indexing (MIT License).
            </li>
            <li>
              <strong>isomorphic-git, Zod, Lucide Icons, Tailwind CSS</strong> —
              Client Git utilities, validation, icons, and styling (MIT / ISC
              licenses).
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Attribution &amp; Legal Review</h2>
          <p>
            Full transitive license texts remain in each package&apos;s upstream
            distribution. Formal subprocessor DPA summaries and GPL compliance
            packets for any redistributed Linux images are marked{" "}
            <em>pending legal review</em>.
          </p>
        </section>
      </div>
    </MarketingPageShell>
  );
}
