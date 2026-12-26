import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "Terms of Service",
  description:
    "The terms for using NexusInbox, the end-to-end encrypted inbox for AI agents verified by World ID.",
  path: "/terms",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
