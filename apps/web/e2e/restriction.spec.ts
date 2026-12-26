import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend } from "./_helpers/mocks";

// A warned, stopped or banned person's screens (docs/51 §4).

const SHOTS = process.env.SHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
};

async function open(page: Page, baseURL: string | undefined, restriction: Record<string, unknown>, path = "/") {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  const closed: string[] = [];
  await page.route("**/api/auth/restrictions/*/acknowledge", async (route) => {
    closed.push(route.request().url());
    await route.fulfill({ status: 204 });
  });
  await page.route("**/api/auth/session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user: { id: "00000000-0000-0000-0000-000000000001", display_name: "E2E user" },
        restriction: closed.length
          ? undefined
          : { id: "r1", created_at: "2026-12-27T05:00:00Z", until: null, ...restriction },
      }),
    });
  });
  await seedAuthSessionCookie(page.context(), baseURL);
  await page.goto(path);
  return closed;
}

const inAWeek = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

test("a temporary stop is explained and sending is not offered", async ({ page, baseURL }) => {
  await open(page, baseURL, { level: "suspend", reason: "harassment", until: inAWeek() });
  const notice = page.getByTestId("restriction-notice");
  await expect(notice).toContainText("まで、送信を停止しています");
  await expect(page.locator("button.x-compose")).toBeDisabled();
  await shot(page, "stop-home");
  await notice.getByRole("button", { name: "詳しく見る" }).click();
  const details = page.getByTestId("restriction-details");
  await expect(details).toContainText("嫌がらせ");
  await expect(details).toContainText("メッセージを読む・受け取る");
  await expect(details.getByRole("button", { name: "見直しを求める" })).toBeVisible();
  await shot(page, "stop-details");
  await details.getByRole("button", { name: "閉じる" }).click();
  await expect(details).toHaveCount(0);

  await page.goto("/compose?full=1");
  await expect(page.getByTestId("stopped-note")).toContainText("まで送信できません。");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/conversations");
  await expect(notice).toBeVisible();
  await expect(page.locator(".x-fab")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "stop-phone");
});

test("a ban stays on the screen and leaving says what is kept", async ({ page, baseURL }) => {
  await open(page, baseURL, { level: "ban", reason: "fraud" }, "/settings/profile");
  await expect(page.getByTestId("restriction-notice")).toContainText("利用を停止しています");
  await expect(page.getByTestId("delete-while-stopped")).toContainText("退会しても、利用の停止は続きます。");
  await page.getByTestId("delete-while-stopped").scrollIntoViewIfNeeded();
  await shot(page, "ban-profile");
});

test("a warning stops nothing and goes once closed", async ({ page, baseURL }) => {
  const closed = await open(page, baseURL, { level: "warn", reason: "spam" });
  const notice = page.getByTestId("restriction-notice");
  await expect(notice).toContainText("理由: 公開した名刺の内容（宣伝・迷惑な内容）");
  await expect(page.locator("a.x-compose")).toBeVisible();
  await notice.getByRole("button", { name: "詳しく見る" }).click();
  await expect(page.getByTestId("restriction-details").getByRole("link", { name: "お問い合わせ" })).toHaveAttribute("href", /docs\.google\.com/);
  await page.getByTestId("restriction-details").getByRole("button", { name: "確認しました" }).click();
  await expect(notice).toHaveCount(0);
  expect(closed).toHaveLength(1);
});

test("the reason of a stop says what it rests on", async ({ page, baseURL }) => {
  await open(page, baseURL, { level: "warn", reason: "sending" });
  await expect(page.getByTestId("restriction-notice")).toContainText("理由: 送信のしかた（送りすぎの制限を、くり返し避けた）");
});

test("a refused sign-in is explained on the login page, once", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  // Left by the World ID page; set from a page that does not read it.
  await page.goto("/privacy");
  await page.evaluate(() => sessionStorage.setItem("nexusinbox.banned", "1"));
  await page.goto("/login");
  const refused = page.getByTestId("login-banned");
  await expect(refused).toContainText("このアカウントは利用できません");
  await shot(page, "banned-login");
  await refused.getByRole("button", { name: "閉じる" }).click();
  await expect(refused).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("login-root")).toBeVisible();
  await expect(refused).toHaveCount(0);
});
