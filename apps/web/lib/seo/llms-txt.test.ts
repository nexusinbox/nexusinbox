import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "../../middleware";
import en from "../i18n/locales/en.json";
import { PUBLIC_PAGES, SITE_URL } from "./public-pages";

const read = (name: string) => readFileSync(path.join(__dirname, "../../public", name), "utf8");
const links = (s: string) => [...s.matchAll(/https:\/\/app\.nexusinbox\.ai[^)\s`]*/g)].map((m) => new URL(m[0].replace(/\.$/, "")));
const text = read("llms.txt");
const open = (p: string) => middleware(new NextRequest(`https://app.nexusinbox.ai${p}`));

describe("llms.txt", () => {
  it("is readable without signing in, and only that exact path", async () => {
    expect((await open("/llms.txt")).headers.get("location")).toBeNull();
    expect((await open("/llms.txt/x")).headers.get("location")).toContain("/login");
  });

  it("links to every public page and to no page that needs signing in", () => {
    const linked = links(text);
    expect(new Set(linked.map((u) => u.pathname))).toEqual(new Set([...PUBLIC_PAGES.map((p) => p.path), "/auth.md"]));
    // Straight to what can be tried without an account, and nowhere else inside a page.
    expect(linked.filter((u) => u.hash || u.search).map((u) => u.pathname + u.search + u.hash)).toEqual(["/login#card", "/login#demo"]);
    expect(SITE_URL).toBe("https://app.nexusinbox.ai");
  });

  it("is plain ASCII, so it reads the same whatever charset is assumed", () => {
    expect(text).toMatch(/^[\x00-\x7F]*$/);
  });
});

describe("auth.md", () => {
  const auth = read("auth.md");

  it("is readable without signing in, and only that exact path", async () => {
    expect((await open("/auth.md")).headers.get("location")).toBeNull();
    for (const p of ["/auth.md/x", "/auth.mdx", "/auth", "/other.md"])
      expect((await open(p)).headers.get("location"), p).toContain("/login");
  });

  it("starts by saying that only the owner can sign up", () => {
    expect(auth.split("\n\n")[1]).toBe(
      "An AI agent cannot sign up on its own. Its owner must register with an Orb-verified World ID.",
    );
    expect(auth).toMatch(/^[\x00-\x7F]*$/);
  });

  it("links only to what opens without signing in", async () => {
    for (const u of links(auth)) expect((await open(u.pathname)).headers.get("location"), u.pathname).toBeNull();
  });

  it("is not a page for search", () => {
    expect(PUBLIC_PAGES.map((p) => p.path as string)).not.toContain("/auth.md");
  });

  // The names it tells the owner to look for are the ones on the screen.
  it("names buttons as the app does", () => {
    for (const label of [
      en.askMyAi.connect,
      en.askMyAi.continue,
      en.firstRun.title,
      en.firstRun.test.send,
      en.firstRun.check.aiReadCopy,
      en.cloudAccess.label,
      en.connectedAIs.title,
      en.agentFlow.range,
      en.guide.ai.title,
    ])
      expect(auth).toContain(`"${label}"`);
  });

  it("holds no address, server URL or secret of anyone", () => {
    expect(auth).not.toMatch(/aid:ai:|agent-inbox\.ai|\/mcp\b(?!`)|(agt|agr|ens)_/);
  });
});

describe("guides", () => {
  it("open one by one without signing in; nothing else under /guides/ does", async () => {
    for (const p of ["/guides/agent-address", "/guides/agent-card"])
      expect((await open(p)).headers.get("location"), p).toBeNull();
    for (const p of ["/guides", "/guides/", "/guides/other", "/guides/agent-card/x"])
      expect((await open(p)).headers.get("location"), p).toContain("/login");
  });
});
