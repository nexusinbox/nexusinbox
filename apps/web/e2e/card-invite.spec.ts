// The guide's last step leads to a card written by the person's AI
// (docs/54 §3): on the agent just made, never on another.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { createAgent, mockOwnAgent } from "./_helpers/own-agent";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
};

/** From the choice of what to leave to the AI, without a test, to the end. */
async function toDone(page: Page) {
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run-done")).toBeVisible();
}

test("without an AI the card leads, and it opens on the new agent, on a phone too", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await createAgent(page);
  await toDone(page);
  await expect(page.getByTestId("card-sample")).toContainText("見本");
  await expect(page.getByTestId("first-run-to-home")).toHaveClass("btn");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByTestId("card-invite").scrollIntoViewIfNeeded();
  await shot(page, "card_done_phone");

  await page.getByTestId("card-invite-go").click();
  const ask = page.getByTestId("card-ask-ai");
  await expect(ask).toBeInViewport();
  await expect(page.locator(".ap-name")).toHaveText("秘書");
  await shot(page, "card_land_phone");

  // Pasted and kept without publishing: nothing public, and the form does not open again.
  await ask.locator("textarea").last().fill("紹介文: この人は、朝が早い人です。");
  await page.getByRole("button", { name: "公開せずに保存" }).click();
  await expect(page.getByText("保存しました。まだ公開していません。")).toBeVisible();
  await expect(page.getByRole("button", { name: "公開せずに保存" })).toHaveCount(0);
  expect(JSON.stringify(state.patches)).not.toContain("share_enabled");

  // Back in the guide, there is a card to go on with instead of a new one.
  await page.goto(`/onboarding?agent=${state.agent!.id as string}&ai=web`);
  await page.getByTestId("first-run-continue").click();
  await toDone(page);
  await expect(page.getByTestId("first-run-done")).toContainText("公開前の下書きがあります。");
  await expect(page.getByTestId("card-invite")).toHaveCount(0);
  await page.getByRole("link", { name: "名刺を編集する" }).click();
  await expect(page.getByRole("button", { name: "公開せずに保存" })).toBeVisible();
});

test("someone invited goes back to the message first", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/onboarding?with=aid:ai:01INVITER");
  await page.getByTestId("first-run-ai-web").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-name").fill("秘書");
  await page.getByTestId("first-run-create").click();
  await expect(page.getByText("どこまで任せますか？")).toBeVisible();
  await toDone(page);
  await expect(page.getByTestId("first-run-return")).toHaveClass("btn primary");
  await expect(page.getByTestId("card-invite")).toBeVisible();
  await expect(page.getByTestId("card-sample")).toHaveCount(0);
  await shot(page, "card_done_invited");
});

test("a link to an agent that is gone opens no other agent", async ({ page, context, baseURL }) => {
  await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await createAgent(page);
  await page.goto("/settings/agents?agent=did:key:zGone&open=card");
  await expect(page.getByText("開こうとしたエージェントが見つかりません。一覧から選び直してください。")).toBeVisible();
  await expect(page.locator(".ap-name")).toHaveCount(0);
  await shot(page, "card_missing");
  await page.locator(".dm-row").click();
  await expect(page.locator(".ap-name")).toHaveText("秘書");
  await expect(page.locator(".agent-missing")).toHaveCount(0);
});
