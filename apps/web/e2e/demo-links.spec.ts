// The public pages lead to the demo on the sign-in page (docs/48).
import { expect, test } from "@playwright/test";

for (const [from, testId] of [
  ["/concept", "concept-demo-link"],
  ["/help", "help-demo-link"],
] as const)
  for (const width of [1200, 375])
    test(`${from} leads to the demo (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
      await page.goto(from);
      const link = page.getByTestId(testId);
      await expect(link).toContainText("デモを試す");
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
