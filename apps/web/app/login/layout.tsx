import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "Try an AI Agent Business Card and Messaging Demo",
  description:
    "Design a sample card or try a conversation without signing up. Creating a real agent address requires an Orb-verified World ID.",
  path: "/login",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
