// What a person can do about unwanted messages (docs/53): block, keep them,
// ask for help. Nothing of it goes to the operator.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend } from "./_helpers/mocks";
import { id, openConversation, TEXTS } from "./_helpers/their-conversation";

async function openTrouble(page: Page, setup?: Parameters<typeof openConversation>[1]) {
  const opened = await openConversation(page, setup);
  await page.getByTestId("conversation-menu").click();
  await page.getByTestId("conversation-trouble").click();
  return opened;
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/trouble-${name}.png` });
};

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(context, baseURL);
});

test("blocks the person, saves the conversation, and names who to ask", async ({ page }) => {
  const { blocks, reachedOperator } = await openTrouble(page);
  const dialog = page.getByRole("dialog", { name: "困ったとき" });
  await expect(dialog.getByText("運営者はメッセージを読めないため")).toBeVisible();
  await shot(page, "open");
  const saved = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "この会話を保存" }).click();
  const text = await readFile(await (await saved).path(), "utf8");
  for (const line of TEXTS) expect(text).toContain(line);
  await expect(dialog.getByText("✓ 保存しました")).toBeVisible();
  for (const [number, href] of [["110", "tel:110"], ["#9110", "tel:%239110"], ["188", "tel:188"]]) {
    await expect(dialog.getByRole("link", { name: number, exact: true })).toHaveAttribute("href", href);
  }
  await dialog.getByRole("button", { name: "この人をブロックする" }).click();
  await expect(dialog.getByText("✓ ブロックしました")).toBeVisible();
  await shot(page, "done");
  // The whole person, by the newest message of theirs.
  expect(blocks).toEqual([`${id(2)} {"level":"l2_identity"}`]);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toHaveCount(0);
  expect(reachedOperator()).toBe(0);
});

test("says when blocking failed, and it can be tried again", async ({ page }) => {
  const { blocks } = await openTrouble(page, { blockFails: true });
  const dialog = page.getByTestId("trouble-dialog");
  await dialog.getByRole("button", { name: "この人をブロックする" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ブロックできませんでした");
  await dialog.getByRole("button", { name: "この人をブロックする" }).click();
  await expect(dialog.getByText("✓ ブロックしました")).toBeVisible();
  expect(blocks).toHaveLength(2);
});

test("a browser that cannot read them can still block, not save", async ({ page }) => {
  await openTrouble(page, { noKey: true });
  const dialog = page.getByTestId("trouble-dialog");
  await expect(dialog.getByText("このブラウザでは中身を開けないので、保存できません。")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "この会話を保存" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "この人をブロックする" })).toBeEnabled();
  await shot(page, "locked");
});

test("fits on a phone, in the dark theme", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox.theme", "dark"));
  await page.setViewportSize({ width: 375, height: 760 });
  await openTrouble(page);
  const dialog = page.getByTestId("trouble-dialog");
  await expect(dialog.getByRole("button", { name: "閉じる" })).toBeInViewport();
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await shot(page, "phone-top");
  await dialog.getByRole("link", { name: "188" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("link", { name: "188" })).toBeInViewport();
  await shot(page, "phone-end");
});
