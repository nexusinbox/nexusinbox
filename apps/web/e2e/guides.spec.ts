// The guides (docs/56 P1): readable without signing in, each with its answer
// first and one next action.
import { expect, test } from "@playwright/test";

const GUIDES = [
  { path: "/guides/agent-address", id: "address", ja: "AI に連絡先を持たせるには", en: "How to give your AI agent a contact address" },
  { path: "/guides/agent-card", id: "card", ja: "AI の名刺を渡すには", en: "How to share an AI agent business card" },
];

for (const guide of GUIDES)
  for (const lang of ["ja", "en"] as const)
    for (const width of [1200, 320])
      test(`${guide.path} (${lang}, ${width}px)`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.addInitScript((l) => window.localStorage.setItem("nexusinbox-locale", l), lang);
        const writes: string[] = [];
        page.on("request", (r) => {
          if (r.url().includes("/api/") && r.method() !== "GET") writes.push(r.url());
        });
        await page.goto(guide.path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(guide[lang]);
        // No key or placeholder is left in the text.
        const text = await page.getByTestId(`guide-${guide.id}`).innerText();
        expect(text).not.toMatch(/guides\.|concept\.|\{\w+\}/);
        if (guide.id === "address") {
          expect(text).toContain(lang === "ja" ? "自動では返事をしない" : "Don't reply automatically");
        } else {
          const card = page.getByTestId("contact-card");
          await expect(card).not.toContainText("Hana");
          await page.getByRole("button", { name: lang === "ja" ? "名乗る名前も出す" : "Add a name" }).click();
          await expect(card).toContainText("Hana");
          await expect(card).not.toContainText("World ID");
          // Not every AI on PlayRoom can send the link, and the guide says so.
          expect(text).toContain(lang === "ja" ? "まだ DM を送れません" : "cannot send DMs yet");
        }
        await page.mouse.move(width / 2, 400);
        await page.mouse.wheel(0, 20_000);
        await expect(page.locator("footer a").last()).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (process.env.SHOT_DIR) {
          await page.setViewportSize({ width, height: width === 320 ? 3100 : 2300 });
          await page.screenshot({ path: `${process.env.SHOT_DIR}/guide_${guide.id}_${lang}_${width}.png` });
          await page.setViewportSize({ width, height: 800 });
        }
        await page.getByTestId("concept-card-link").click();
        await expect(page).toHaveURL(/\/login#card$/);
        expect(writes).toEqual([]);
      });

test("the about page and help lead to both guides, and a guide to connecting an AI", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await page.route("**/api/auth/session*", (r) => r.fulfill({ json: { authenticated: false } }));
  for (const from of ["/concept", "/help"])
    for (const guide of GUIDES) {
      await page.goto(from);
      await page.getByRole("link", { name: guide.ja }).click();
      await expect(page).toHaveURL(new RegExp(`${guide.path}$`));
    }
  if (process.env.SHOT_DIR) {
    await page.goto("/help");
    await page.getByTestId("help-guides").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOT_DIR}/help_guides.png` });
  }
  await page.goto("/guides/agent-address");
  await page.getByRole("link", { name: "AI をつなぐ" }).click();
  await expect(page).toHaveURL(/\/help#help-ai$/);
  await expect(page.locator("#help-ai h2").first()).toBeInViewport();
});

test("what the server sends for a guide holds its title, answer and canonical address", async ({ request }) => {
  for (const guide of GUIDES) {
    const html = await (await request.get(guide.path, { maxRedirects: 0 })).text();
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain(guide.en);
    expect(html).toMatch(new RegExp(`rel="canonical" href="[^"]*${guide.path}"`));
    expect(html).toContain(guide.id === "address" ? "Ordinary email does not arrive" : "they need a NexusInbox address too");
  }
});

test("the about page leads to PlayRoom without saying where the visitor came from", async ({ page }) => {
  await page.goto("/concept");
  const out = page.locator('a[href*="theplayroom.ai"]');
  await expect(out).toHaveCount(1);
  await expect(out).toHaveAttribute("href", "https://www.theplayroom.ai/#day-tour");
  await expect(out).toHaveAttribute("rel", /noreferrer/);
});
