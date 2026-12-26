import type { Metadata } from "next";
import type { ReactNode } from "react";

// Framed by /login only; keep it out of search and drop /login's canonical.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
