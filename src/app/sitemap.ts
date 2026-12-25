import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";
import { SITE_ROUTES } from "@/lib/site-content";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.APP_ORIGIN?.trim() || BRAND.productionUrl;
  const now = new Date();
  return SITE_ROUTES.map((route) => ({
    url: `${base.replace(/\/$/, "")}${route.href}`,
    lastModified: now,
    changeFrequency: route.href === "/" ? "weekly" : "monthly",
    priority: route.href === "/" ? 1 : route.href === "/features" || route.href === "/how-it-works" ? 0.85 : 0.7,
  }));
}
