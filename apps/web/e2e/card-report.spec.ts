// Reporting a public card, and asking for a review of a stop (docs/51 stage
// C): what is written is sealed, and each screen says what happens next.
import { createServer } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { openReport } from "@nexusinbox/core/report";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";
import { testReportPrivateKey } from "./_helpers/report-key";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, animations: "disabled" });
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
});

test.describe("a public card", () => {
  const THEM = "aid:ai:01E2ECARD";
  let api: ReturnType<typeof createServer>;
  test.beforeAll(async ({}, info) => {
    // The page is rendered on the server, which asks the API itself.
    api = createServer((_, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ label: "Rex", bio: "口座の確認が必要な方は、すぐにご連絡ください。", owner_name: "○○銀行サポート", card: null, avatar_color: 1 }));
    });
    const port = Number(new URL(info.project.use.baseURL!).port) + 1000;
    await new Promise<void>((done) => api.listen(port, "127.0.0.1", done));
  });
  test.afterAll(() => void api.close());

  async function mockReports(page: Page, status: Record<string, unknown> = {}, answer = 201) {
    const sent: string[] = [];
    await page.route("**/api/reports", (r) =>
      r.fulfill({ json: { remaining: 10, reported_message_ids: [], reported_card_aids: [], ...status } }),
    );
    await page.route("**/api/reports/card", (r) => {
      sent.push(r.request().postData() ?? "");
      return r.fulfill(answer === 201 ? { status: 201 } : { status: answer, json: { error: "x", message: "x" } });
    });
    return sent;
  }

  test("is reported with a sealed note", async ({ page, context, baseURL }) => {
    await seedAuthSessionCookie(context, baseURL);
    const sent = await mockReports(page);
    await page.goto(`/to/${THEM}`);
    await page.getByTestId("report-card").scrollIntoViewIfNeeded();
    await shot(page, "cc-page");
    await page.getByTestId("report-card").click();
    const dialog = page.getByTestId("report-card-dialog");
    const send = dialog.getByRole("button", { name: "通報する" });
    await expect(send).toBeDisabled();
    await dialog.getByRole("radio", { name: "詐欺・なりすまし" }).check();
    await dialog.getByLabel(/補足/).fill("本物の銀行ではありません");
    await shot(page, "cc-form");
    await send.click();
    await expect(dialog).toContainText("通報を受け付けました");
    await expect(dialog).toContainText("この人からのメッセージは、もう届きません。");
    const { sealed, ...rest } = JSON.parse(sent[0]);
    expect(rest).toEqual({ aid: THEM, reason: "fraud", block: true });
    expect((await openReport(sealed, await testReportPrivateKey())).note).toBe("本物の銀行ではありません");
    await dialog.getByRole("button", { name: "閉じる" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("needs a sign-in, and comes back to the report after it", async ({ page, context, baseURL }) => {
    await mockReports(page);
    await page.goto(`/to/${THEM}`);
    await page.getByTestId("report-card").click();
    const dialog = page.getByTestId("report-card-dialog");
    await expect(dialog).toContainText("通報するには、ログインが必要です");
    await shot(page, "cc-login");
    const href = await dialog.getByRole("link", { name: "ログインする" }).getAttribute("href");
    const back = new URL(href!, baseURL).searchParams.get("next")!;
    expect(back).toBe(`/to/${encodeURIComponent(THEM)}?report=1`);
    // Not offered again on a reload, signed in or not.
    await page.goto(back);
    await expect(page.getByTestId("report-card")).toBeVisible();
    await expect(page).toHaveURL(/\/to\/[^?]+$/);
    await expect(dialog).toHaveCount(0);
    await seedAuthSessionCookie(context, baseURL);
    await page.goto(back);
    await expect(dialog.getByRole("heading", { name: "この名刺を通報する" })).toBeVisible();
    await expect(page).toHaveURL(/\/to\/[^?]+$/);
  });

  test("is not reported twice, past the limit, or by its owner", async ({ page, context, baseURL }) => {
    await seedAuthSessionCookie(context, baseURL);
    const open = async (text: string) => {
      await page.goto(`/to/${THEM}`);
      await page.getByTestId("report-card").click();
      await expect(page.getByTestId("report-card-dialog")).toContainText(text);
    };
    await mockReports(page, { reported_card_aids: [THEM] });
    await open("この名刺は、もう通報しています");
    await mockReports(page, { remaining: 0 });
    await open("今日はこれ以上通報できません");
    // Taken down while the form was open.
    await mockReports(page, {}, 404);
    await open("いまの名刺の内容を、運営者に渡します。");
    await page.getByRole("radio", { name: "そのほか" }).check();
    await page.getByRole("button", { name: "通報する", exact: true }).click();
    await expect(page.getByTestId("report-card-dialog")).toContainText("もう公開されていません");

    await page.goto(`/to/${SEED_AGENT.aid}`);
    await expect(page.getByTestId("public-agent-name")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("report-card")).toHaveCount(0);
  });

  test("fits a phone in the dark theme", async ({ page, context, baseURL }) => {
    await page.addInitScript(() => window.localStorage.setItem("nexusinbox.theme", "dark"));
    await page.setViewportSize({ width: 375, height: 760 });
    await seedAuthSessionCookie(context, baseURL);
    await mockReports(page);
    await page.goto(`/to/${THEM}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByTestId("report-card").click();
    const dialog = page.getByTestId("report-card-dialog");
    await expect(dialog.getByRole("button", { name: "通報する" })).toBeInViewport();
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    await shot(page, "cc-phone");
  });
});

test.describe("a stop", () => {
  async function stopped(page: Page, restriction: Record<string, unknown>) {
    const state = { restriction: { id: "r1", reason: "harassment", created_at: "2026-12-27T05:00:00Z", until: null, ...restriction } as Record<string, unknown> | undefined };
    const sent: string[] = [];
    await page.route("**/api/auth/session", (r) =>
      r.fulfill({ json: { authenticated: true, user: { id: "00000000-0000-0000-0000-000000000001", display_name: "E2E user" }, restriction: state.restriction } }),
    );
    await page.route("**/api/auth/restrictions/r1/appeal", (r) => {
      sent.push(r.request().postData() ?? "");
      state.restriction = { ...state.restriction, appeal: { open: true, at: "2026-12-28T05:00:00Z" } };
      return r.fulfill({ status: 201 });
    });
    await page.route("**/api/auth/restrictions/r1/acknowledge", (r) => {
      state.restriction = undefined;
      return r.fulfill({ status: 204 });
    });
    return sent;
  }
  const inAWeek = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

  test("can be appealed once, sealed", async ({ page, context, baseURL }) => {
    await seedAuthSessionCookie(context, baseURL);
    const sent = await stopped(page, { level: "suspend", until: inAWeek() });
    await page.goto("/");
    const notice = page.getByTestId("restriction-notice");
    await notice.getByRole("button", { name: "詳しく見る" }).click();
    const dialog = page.getByTestId("restriction-details");
    await shot(page, "cc-stop");
    await dialog.getByRole("button", { name: "見直しを求める" }).click();
    const send = dialog.getByRole("button", { name: "送る" });
    await expect(send).toBeDisabled();
    const text = "AI の自動返信が、同じ文を何度も送っていました。設定を直しました。";
    await dialog.getByRole("textbox").fill(text);
    await expect(dialog).toContainText(`${text.length} / 1000`);
    await shot(page, "cc-ask");
    // Looking at the reason again does not lose what was written.
    await dialog.getByRole("button", { name: "戻る" }).click();
    await dialog.getByRole("button", { name: "見直しを求める" }).click();
    await expect(dialog.getByRole("textbox")).toHaveValue(text);
    await send.click();
    await expect(dialog).toContainText("見直しの依頼を受け付けました");
    expect(Object.keys(JSON.parse(sent[0]))).toEqual(["sealed"]);
    expect((await openReport(JSON.parse(sent[0]).sealed, await testReportPrivateKey())).note).toBe(text);
    await dialog.getByRole("button", { name: "閉じる" }).click();
    await expect(notice).toContainText("見直しの依頼を受け付けています。");
    await notice.getByRole("button", { name: "詳しく見る" }).click();
    await expect(page.getByTestId("appeal-state")).toContainText("送った日: 12月28日");
    await expect(dialog.getByRole("button", { name: "見直しを求める" })).toHaveCount(0);
  });

  test("that is kept says so", async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await seedAuthSessionCookie(context, baseURL);
    await stopped(page, { level: "ban", reason: "fraud", appeal: { open: false, at: "2026-12-30T05:00:00Z" } });
    await page.goto("/");
    await expect(page.getByTestId("restriction-notice")).toContainText("見直しましたが、停止は続きます。");
    await page.getByRole("button", { name: "詳しく見る" }).click();
    await expect(page.getByTestId("appeal-state")).toContainText("見直した日: 12月30日");
    await shot(page, "cc-kept");
  });

  test("that is lifted is announced, and sending is back", async ({ page, context, baseURL }) => {
    await seedAuthSessionCookie(context, baseURL);
    await stopped(page, { level: "lifted", until: inAWeek() });
    await page.goto("/");
    const notice = page.getByTestId("restriction-notice");
    await expect(notice).toContainText("停止を解きました");
    await expect(page.locator("a.x-compose")).toBeVisible();
    await shot(page, "cc-lifted");
    await notice.getByRole("button", { name: "確認しました" }).click();
    await expect(notice).toHaveCount(0);
  });

  test("a card taken down is named, and nothing else stops", async ({ page, context, baseURL }) => {
    await seedAuthSessionCookie(context, baseURL);
    await stopped(page, { level: "warn", reason: "fraud", card: "Rex" });
    await page.goto("/");
    await expect(page.getByTestId("restriction-notice")).toContainText("名刺の公開を止めました");
    await page.getByRole("button", { name: "詳しく見る" }).click();
    const dialog = page.getByTestId("restriction-details");
    await expect(dialog).toContainText("Rex");
    await expect(dialog).toContainText("内容を直せば、また公開できます。");
    await expect(dialog.getByRole("link", { name: "お問い合わせ" })).toBeVisible();
    await shot(page, "cc-card");
  });
});
