import type { Metadata } from "next";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { FAQ_ITEMS } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "FAQ",
  description:
    "Clear answers about Orivelo AI capabilities, E2B Cloud Runtime, Kado inference, multilingual support, privacy, and limits.",
};

export default function FaqPage() {
  return (
    <MarketingPageShell
      eyebrow="FAQ"
      title="Clear answers before you sign in."
      lead="Straightforward details about what works right now, how your data is handled, and how execution limits are enforced."
    >
      <div className="orv-prose">
        {FAQ_ITEMS.map((item) => (
          <section key={item.q}>
            <h2>{item.q}</h2>
            <p>{item.a}</p>
          </section>
        ))}
      </div>
    </MarketingPageShell>
  );
}
