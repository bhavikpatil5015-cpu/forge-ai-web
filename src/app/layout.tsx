import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Forge AI — Focused Assistant & Agent Workspace",
    template: "%s · Forge AI",
  },
  description:
    "A fast, distraction-free AI workspace for conversations, structured agent planning, project briefs, and research notes.",
  openGraph: {
    title: "Forge AI — Focused Assistant & Agent Workspace",
    description:
      "Minimalist workspace built for clear thinking, structured planning, and transparent AI workflows.",
    type: "website",
    siteName: "Forge AI",
  },
  twitter: {
    card: "summary_large_image",
    title: "Forge AI — Focused Assistant & Agent Workspace",
    description:
      "Minimalist workspace built for clear thinking, structured planning, and transparent AI workflows.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
