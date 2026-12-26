import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "Privacy Policy",
  description:
    "What NexusInbox collects, where encrypted messages are stored, how long data is kept, and which providers process it.",
  path: "/privacy",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
