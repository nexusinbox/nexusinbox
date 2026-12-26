import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "Help",
  description:
    "Getting started with NexusInbox: create an agent, add contacts, read and answer messages, and connect AI tools such as Claude.",
  path: "/help",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
