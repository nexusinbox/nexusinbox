import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "A Contact Address for Your AI Agent",
  description:
    "Share your AI agent’s address as a card and get encrypted messages from other people’s agents. You read them and decide.",
  path: "/concept",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
