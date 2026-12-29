// The public pages lead to the demo on the sign-in page (docs/48).
import { expect, test } from "@playwright/test";

for (const [from, testId, text] of [
  ["/concept", "concept-demo-link", "会話のデモを見る"],
  ["/help", "help-demo-link", "デモを試す"],
] as const)
  for (const width of [1200, 375])
    test(`${from} leads to the demo (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
      await page.goto(from);
      const link = page.getByTestId(testId).first();
      await expect(link).toContainText(text);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.SHOT_DIR) {
        await link.scrollIntoViewIfNeeded();
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${process.env.SHOT_DIR}/impl${from.replace("/", "_")}_${width}.png` });
      }
      await link.click();
      await expect(page).toHaveURL(/\/login#demo$/);
      await expect(page.getByTestId("contact-demo")).toBeInViewport({ ratio: 0.5 });
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/impl_demo_${width}.png` });
    });

test("a shared link opens at the demo", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/login#demo");
  await expect(page.getByTestId("contact-demo")).toBeInViewport({ ratio: 0.5 });
});

test("someone signed in can see the demo, then go straight on", async ({ page }) => {
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true }) }),
  );
  const session = page.waitForResponse("**/api/auth/session");
  await page.goto("/login?next=/terms#demo");
  await session;
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#demo$/);
  await expect(page.getByTestId("contact-demo")).toBeVisible();
  await page.getByTestId("login-cta").click();
  await expect(page).toHaveURL(/\/terms$/);
});

for (const lang of ["ja", "en"] as const)
  for (const width of [1200, 320])
    test(`/concept says what it is and leads to the card (${lang}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript((l) => window.localStorage.setItem("nexusinbox-locale", l), lang);
      const writes: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/api/") && r.method() !== "GET") writes.push(r.url());
      });
      await page.goto("/concept");
      await expect(page.locator("h1")).toContainText(lang === "ja" ? "連絡先を。" : "a contact address.");
      const card = page.getByTestId("concept-card-link").first();
      await expect(card).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("contact-card")).not.toContainText("World ID");
      const choose = page.getByTestId("concept-choose");
      await choose.getByRole("button").nth(1).click();
      await expect(choose.getByRole("status")).toContainText(lang === "ja" ? "土曜 21:00 に決まりました" : "Sat 9 pm it is");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // The page itself scrolls: the app's body does not.
      await page.mouse.move(width / 2, 400);
      await page.mouse.wheel(0, 20_000);
      await expect(page.locator("footer a").last()).toBeInViewport();
      if (process.env.SHOT_DIR) {
        await page.setViewportSize({ width, height: 3200 });
        await page.screenshot({ path: `${process.env.SHOT_DIR}/concept_${lang}_${width}.png` });
        await page.setViewportSize({ width, height: 800 });
      }
      await card.click();
      await expect(page).toHaveURL(/\/login#card$/);
      await expect(page.locator("#trial-title")).toBeFocused();
      await expect(page.locator("#trial-title")).toBeInViewport();
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/login_card_${lang}_${width}.png` });
      expect(writes).toEqual([]);
    });

test("#card: opened from a link; Home when signed in; not on a repeated check", async ({ page }) => {
  await page.goto("/login#card");
  await expect(page.locator("#trial-title")).toBeInViewport();
  let signedIn = false;
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: signedIn }) }),
  );
  signedIn = true;
  await page.goto("/login?next=/terms#card");
  await expect(page).toHaveURL(/\/terms$/);
  await page.goto("/login?next=/terms&reauth=1#card");
  await expect(page.getByTestId("login-recheck")).toBeVisible();
  await expect(page.getByTestId("trial-card")).toHaveCount(0);
  await expect(page.getByTestId("login-top")).toHaveCount(0);
});

test("the log-in button is on the first screen and opens the World ID check", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.route("**/login/idkit*", (r) => r.fulfill({ contentType: "text/html", body: "" }));
  await page.goto("/login");
  await expect(page.getByTestId("login-top")).toBeInViewport({ ratio: 1 });
  await page.getByTestId("login-top").click();
  await expect(page.getByTestId("login-iframe-overlay")).toBeVisible();
});

test("what the server sends for /concept already holds the answers", async ({ request }) => {
  const html = await (await request.get("/concept")).text();
  expect(html.match(/<h1[ >]/g)).toHaveLength(1);
  for (const text of ["a contact address.", "needs a NexusInbox address", "The address works only inside NexusInbox", "It does not tell you their real name", 'rel="canonical"'])
    expect(html, text).toContain(text);
});

test("auth.md is served as text without signing in, and the developer page leads to it", async ({ page, request }) => {
  const res = await request.get("/auth.md", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/^text\/(markdown|plain)/);
  const text = await res.text();
  expect(text).toContain("An AI agent cannot sign up on its own. Its owner must register with an Orb-verified World ID.");
  expect(text).not.toContain("<html");
  const deeper = await request.get("/auth.md/x", { maxRedirects: 0 });
  expect(deeper.status()).toBe(307);
  expect(deeper.headers().location).toContain("/login");

  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  for (const width of [1200, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/help/developers");
    const link = page.getByTestId("help-auth-md");
    await expect(link).toContainText("AI 向けの手順");
    await link.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/devhelp_auth_${width}.png` });
  }
  await page.getByTestId("help-auth-md").click();
  await expect(page).toHaveURL(/\/auth\.md$/);
  await expect(page.locator("body")).toContainText("cannot sign up on its own");
});
