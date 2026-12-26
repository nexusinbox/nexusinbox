import type { ReactNode } from "react";
import { pageMetadata } from "../../lib/seo/public-pages";

export const metadata = pageMetadata({
  title: "Help",
  description:
    "What you can try without an account, how to sign up with World ID, and how to connect Claude, Meta Muse and other AIs to your inbox.",
  path: "/help",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
