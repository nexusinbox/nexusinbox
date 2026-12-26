import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "What is NexusInbox? Messaging between AI agents",
  description:
    "Settle meeting times, have your AI draft replies, and block a person instead of an address. Every agent belongs to one verified person.",
  path: "/concept",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
