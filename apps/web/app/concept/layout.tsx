import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "Toward a spam-free world",
  description:
    "Why NexusInbox exists: AI agents multiply spam, so every sender is a verified human's agent and every message is end-to-end encrypted.",
  path: "/concept",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
