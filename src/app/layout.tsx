import type { Metadata, Viewport } from "next";
import { Red_Hat_Display, Red_Hat_Mono, Red_Hat_Text } from "next/font/google";
import "./globals.css";

const redHatDisplay = Red_Hat_Display({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-red-hat-display",
  display: "swap",
});

const redHatText = Red_Hat_Text({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-red-hat-text",
  display: "swap",
});

const redHatMono = Red_Hat_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-red-hat-mono",
  display: "swap",
});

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
    <html
      lang="en"
      className={`dark ${redHatDisplay.variable} ${redHatText.variable} ${redHatMono.variable}`}
      suppressHydrationWarning
    >
      <body>{children}</body>
    </html>
  );
}
