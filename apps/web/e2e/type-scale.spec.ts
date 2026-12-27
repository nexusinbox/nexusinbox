// The type scale, and fields large enough that an iPhone does not zoom the
// page in when one is tapped.
import { expect, test } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend } from "./_helpers/mocks";

test("text follows the scale; fields are 16px on a phone and fit", async ({ page, context, baseURL }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await seedAuthSessionCookie(context, baseURL);
  await mockNexusInboxBackend(page);
  await page.goto("/conversations");
  const search = page.locator(".x-search input").first();
  await expect(search).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("15px");
  await expect(search).toHaveCSS("font-size", "15px");

  await page.setViewportSize({ width: 320, height: 740 });
  for (const path of ["/", "/conversations", "/compose", "/contacts", "/settings/agents", "/settings/audit", "/settings/profile", "/onboarding"]) {
    await page.goto(path);
    await expect(page.locator("main").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    const small = await page.locator("input, textarea, select").evaluateAll((all) =>
      all.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.outerHTML.slice(0, 120)),
    );
    expect(small, path).toEqual([]);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/ts${path.replaceAll("/", "_")}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});

test("the language button stays clear of the first line on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  for (const path of ["/login", "/concept", "/terms", "/privacy"]) {
    await page.goto(path);
    const button = await page.locator(".ai-concept-lang-toggle").boundingBox();
    const first = await page.locator(".ai-concept-scroll > *").first().boundingBox();
    expect(first!.y - (button!.y + button!.height), path).toBeGreaterThanOrEqual(12);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/lang${path.replaceAll("/", "_")}.png` });
  }
});
