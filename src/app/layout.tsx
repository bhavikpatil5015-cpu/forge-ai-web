import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Forge AI — AI Software Development Workspace",
    template: "%s · Forge AI",
  },
  description:
    "Build, inspect, and plan software in one focused workspace with Code Studio, local QuickJS execution, diffs, checkpoints, and automatic intent routing.",
  openGraph: {
    title: "Forge AI — AI Software Development Workspace",
    description:
      "Build, inspect, and plan software in one focused workspace with Code Studio, local QuickJS execution, diffs, checkpoints, and verified cloud sync.",
    type: "website",
    siteName: "Forge AI",
  },
  twitter: {
    card: "summary_large_image",
    title: "Forge AI — AI Software Development Workspace",
    description:
      "Build, inspect, and plan software in one focused workspace with Code Studio, local QuickJS execution, diffs, checkpoints, and verified cloud sync.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f0ea" },
    { media: "(prefers-color-scheme: dark)", color: "#121110" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Red+Hat+Display:wght@500;600&family=Red+Hat+Mono:wght@400;500&family=Red+Hat+Text:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
