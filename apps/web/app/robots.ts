import type { MetadataRoute } from "next";
import { SITE_URL } from "../lib/seo/public-pages";

// /to/ stays crawlable so search engines can read its noindex tag.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
