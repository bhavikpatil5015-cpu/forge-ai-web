import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Forge AI — AI Software Development Workspace",
    template: "%s · Forge AI",
  },
  description:
    "A focused AI development workspace pairing Assistant conversations, structured Agent planning, Code Studio, sandboxed previews, and static Cortex checks.",
  openGraph: {
    title: "Forge AI — AI Software Development Workspace",
    description:
      "Build, inspect, and plan software in one calm workspace with Code Studio, local QuickJS execution, diffs, checkpoints, and verified cloud sync.",
    type: "website",
    siteName: "Forge AI",
  },
  twitter: {
    card: "summary_large_image",
    title: "Forge AI — AI Software Development Workspace",
    description:
      "Build, inspect, and plan software in one calm workspace with Code Studio, local QuickJS execution, diffs, checkpoints, and verified cloud sync.",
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
