import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

export default function robots(): MetadataRoute.Robots {
  const base = (process.env.APP_ORIGIN?.trim() || BRAND.productionUrl).replace(/\/$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/admin", "/workspace"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
