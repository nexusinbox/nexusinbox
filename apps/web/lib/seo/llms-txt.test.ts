import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "../../middleware";
import { PUBLIC_PAGES, SITE_URL } from "./public-pages";

const text = readFileSync(path.join(__dirname, "../../public/llms.txt"), "utf8");
const open = (p: string) => middleware(new NextRequest(`https://app.nexusinbox.ai${p}`));

describe("llms.txt", () => {
  it("is readable without signing in, and only that exact path", async () => {
    expect((await open("/llms.txt")).headers.get("location")).toBeNull();
    expect((await open("/llms.txt/x")).headers.get("location")).toContain("/login");
  });

  it("links to every public page and to no page that needs signing in", () => {
    const linked = [...text.matchAll(/https:\/\/app\.nexusinbox\.ai([^)\s`]*)/g)].map((m) => m[1]);
    expect(new Set(linked)).toEqual(new Set(PUBLIC_PAGES.map((p) => p.path)));
    expect(SITE_URL).toBe("https://app.nexusinbox.ai");
  });

  it("is plain ASCII, so it reads the same whatever charset is assumed", () => {
    expect(text).toMatch(/^[\x00-\x7F]*$/);
  });
});
