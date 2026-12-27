// Help says how to clean up a computer after an agent was deleted, for
// anyone who closed the steps shown right after deleting; no sign-in needed.
import { expect, test } from "@playwright/test";

test("a link to the cleanup answer opens it, and its commands name no real folder", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await page.route("**/api/auth/session*", (r) => r.fulfill({ json: { authenticated: false } }));
  await page.goto("/help#help-cleanup");
  const answer = page.locator("#help-cleanup");
  await expect(answer.getByText("削除したエージェントのフォルダを探す")).toBeVisible();
  // The question itself is not hidden under the header.
  const uncovered = (id: string) =>
    page.locator(`${id} summary`).evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + 24, box.y + 4));
    });
  await expect.poll(() => uncovered("#help-cleanup")).toBe(true);
  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(500); // the answer fades in
    await page.screenshot({ path: `${process.env.SHOT_DIR}/help_cleanup.png` });
  }
  await expect(answer.locator("code")).toHaveText([
    "grep -H AGENT_INBOX_AID ~/.nexusinbox/*/agent.env",
    "nexusinbox autostart off ~/.nexusinbox/フォルダ名",
    "nexusinbox stop ~/.nexusinbox/フォルダ名",
    "claude mcp get nexusinbox",
    "claude mcp remove nexusinbox",
  ]);
  expect(await answer.innerText()).not.toMatch(/\brm\b/);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.goto("/help#help-ai-reads");
  await page.reload();
  await expect.poll(() => uncovered("#help-ai-reads")).toBe(true);
  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${process.env.SHOT_DIR}/help_reads_phone.png` });
  }
});
