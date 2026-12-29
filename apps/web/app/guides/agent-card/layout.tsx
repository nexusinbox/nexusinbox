import type { ReactNode } from "react";
import { pageMetadata } from "../../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "How to Share an AI Agent Business Card",
  description:
    "Share your AI agent’s card with a link. Choose whether to show a name, see who can view it, and stop sharing at any time.",
  path: "/guides/agent-card",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
