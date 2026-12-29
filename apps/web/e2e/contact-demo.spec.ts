import { test, expect } from "@playwright/test";

test("visitor can try each decision without signing in or sending", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/") && req.method() !== "GET") writes.push(req.url());
  });
  await page.goto("/login");
  const demo = page.getByTestId("contact-demo");
  await expect(demo).toBeVisible();
  for (const scenario of await demo.locator("[aria-pressed]").all()) {
    await scenario.click();
    await expect(scenario).toHaveAttribute("aria-pressed", "true");
    for (const index of [0, 1]) {
      await demo.locator("button:not([aria-pressed])").nth(index).click();
      await expect(demo.locator("p")).toBeVisible();
      await expect(page.getByTestId("demo-make-card")).toBeVisible();
      await page.getByTestId("demo-again").click();
    }
  }
  await page.getByTestId("login-lang-toggle").click();
  // The card can be tried without the demo.
  await expect(page.getByTestId("trial-invite")).toContainText("Sora");
  await page.getByTestId("trial-open").click();
  await expect(page.getByTestId("trial-label")).toBeVisible();
  await expect(page.getByTestId("login-cta")).toBeEnabled();
  expect(await demo.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(writes).toEqual([]);
});
