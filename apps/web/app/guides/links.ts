import type { PageLink } from "../_components/PublicPage";

const PATHS = { address: "/guides/agent-address", card: "/guides/agent-card" } as const;

/** How other pages lead to a guide: its own title and what it covers. */
export function guideLink(t: (key: string) => string, guide: keyof typeof PATHS): PageLink {
  return { href: PATHS[guide], title: t(`guides.${guide}.title`), hint: t(`guides.${guide}.hint`) };
}
