import { describe, expect, it } from "vitest";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";

describe("robots and sitemap", () => {
  it("lists only the public pages, never contact cards or the API", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    expect(urls).toEqual(["/concept", "/login", "/guides/agent-address", "/guides/agent-card", "/help", "/help/developers", "/privacy", "/terms"]);
    expect(urls.some((p) => p.startsWith("/to/") || p.startsWith("/api/"))).toBe(false);
  });

  it("keeps /api/ out and points at the sitemap", () => {
    const r = robots();
    expect(r.rules).toEqual({ userAgent: "*", allow: "/", disallow: ["/api/"] });
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/);
  });
});

describe("pageMetadata", () => {
  it("gives each page its own social title and always names both images", async () => {
    const { pageMetadata } = await import("./public-pages");
    const m = pageMetadata({ title: "For developers", description: "d", path: "/help/developers" });
    const og = m.openGraph as { title: string; images: { url: string }[] };
    const tw = m.twitter as { title: string; images: { url: string }[] };
    expect(og.title).toBe("For developers · NexusInbox");
    expect(tw.title).toBe("For developers · NexusInbox");
    expect(og.images[0].url).toBe("/opengraph-image");
    expect(tw.images[0].url).toBe("/twitter-image");
  });
});
