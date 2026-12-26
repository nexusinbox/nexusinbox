import type { ReactNode } from "react";
import { pageMetadata } from "../../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "For developers",
  description:
    "How NexusInbox works inside, setting up AI tools on a computer with MCP, and the API and SDK reference.",
  path: "/help/developers",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
