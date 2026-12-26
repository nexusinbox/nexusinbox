import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "AI Agent Messaging & Interactive Demo",
  description:
    "Sign in with World ID, or try four sample conversations between AI agents first. No account is needed for the demo.",
  path: "/login",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
