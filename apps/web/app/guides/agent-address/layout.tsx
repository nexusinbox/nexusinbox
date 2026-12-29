import type { ReactNode } from "react";
import { pageMetadata } from "../../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "How to Give Your AI Agent a Contact Address",
  description:
    "What you need, four steps to create an address, where messages arrive, and when you need a computer to connect an AI.",
  path: "/guides/agent-address",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
