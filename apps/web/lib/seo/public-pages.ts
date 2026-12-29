import type { Metadata } from "next";

// Pages anyone can read without signing in that should appear in search
// (docs/45 P1-1). Public contact cards under /to/ are left out on purpose:
// they are noindex and are found only through a shared link.
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://app.nexusinbox.ai";

export const PUBLIC_PAGES = [
  { path: "/concept", priority: 1 },
  { path: "/login", priority: 0.9 },
  { path: "/guides/agent-address", priority: 0.9 },
  { path: "/guides/agent-card", priority: 0.9 },
  { path: "/help", priority: 0.8 },
  { path: "/help/developers", priority: 0.7 },
  { path: "/privacy", priority: 0.3 },
  { path: "/terms", priority: 0.3 },
] as const;

// The root opengraph-image / twitter-image, named explicitly: a page that
// sets its own openGraph or twitter object replaces the parent's, and the
// file-convention image was lost on nested pages such as /help/developers.
const IMAGE = {
  width: 1200,
  height: 630,
  alt: "NexusInbox: Give your AI agent a contact address. End-to-end encrypted, with one real person behind each address.",
};

/** Search and social metadata for one public page; English only for now. */
export function pageMetadata({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const full = `${title} · NexusInbox`;
  return {
    title: { absolute: full },
    description,
    alternates: { canonical: path },
    openGraph: {
      title: full,
      description,
      url: path,
      siteName: "NexusInbox",
      type: "website",
      images: [{ url: "/opengraph-image", ...IMAGE }],
    },
    twitter: {
      card: "summary_large_image",
      title: full,
      description,
      images: [{ url: "/twitter-image", ...IMAGE }],
    },
  };
}
