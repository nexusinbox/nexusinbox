// The two day-to-day requests to one's own AI (docs/54 P1): what needs me,
// on Home, and a draft reply to one message, in its conversation.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";
import { id, openConversation, TEXTS } from "./_helpers/their-conversation";

const WORK = { ...SEED_AGENT, id: "00000000-0000-0000-0000-000000000aa2", did: "did:key:zE2EAGENTWORK02", aid: "aid:ai:01E2EWORKAGENT02", label: "仕事用" };
const now = () => new Date().toISOString();
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};
const connect = (page: Page, aids: string[]) =>
  page.route("**/api/agent-credentials*", (r) =>
    r.fulfill({
      json: {
        credentials: aids.map((aid, n) => ({ credential_id: `c${n}`, aid, label: "MacBook Air", status: "active", key_holder: "signer_daemon", activated_at: now(), last_used_at: now(), cloud_access: false, cloud_url: null })),
      },
    }),
  );
const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(context, baseURL);
});

test("Home asks about one inbox, chosen first when there are several", async ({ page }) => {
  await connect(page, [SEED_AGENT.aid, WORK.aid]);
  await page.route("**/api/agents*", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { agents: [SEED_AGENT, WORK] } }) : r.fallback()));
  await page.goto("/");
  await page.locator("summary").filter({ hasText: "普段の AI に頼む" }).click();
  const ask = page.getByTestId("ask-needs-me");
  await expect(ask.getByRole("button", { name: "お願い文をコピー" })).toBeDisabled();
  await ask.getByRole("combobox").selectOption({ label: "仕事用" });
  await expect(ask).toContainText("「仕事用」に届いた新しい 5 通まで");
  await ask.getByRole("button", { name: "お願い文をコピー" }).click();
  await expect(ask.getByRole("status")).toContainText("コピーしました");
  const text = await copied(page);
  expect(text).toContain(WORK.aid);
  expect(text).not.toContain(SEED_AGENT.aid);
  expect(text).not.toContain("create_draft");
  await ask.scrollIntoViewIfNeeded();
  await shot(page, "p1_home");

  // Another inbox starts over; so does narrowing Home to one.
  await ask.getByRole("combobox").selectOption({ label: SEED_AGENT.label });
  await expect(ask.getByRole("status")).toHaveText("");
  await page.locator(".home-select").selectOption({ label: "仕事用" });
  await expect(ask.getByRole("combobox")).toHaveCount(0);
  await expect(ask.locator("textarea")).toHaveValue(new RegExp(WORK.aid));
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("a conversation asks for a reply to the one message picked", async ({ page }) => {
  await connect(page, [SEED_AGENT.aid]);
  await page.route("**/api/agent-drafts*", (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: { drafts: [{ id: "d1", aid: SEED_AGENT.aid, sender_did: SEED_AGENT.did, sender_label: null, recipient_did: "did:key:zElsewhere", recipient_label: null, thread_id: null, in_reply_to: id(0), subject_encrypted: "", encrypted_content: "", content_type: null, via: null, created_at: now(), expires_at: now() }] } })
      : r.fallback(),
  );
  const writes: string[] = [];
  await openConversation(page, { listed: true, canWrite: true });
  await expect(page.getByTestId("dm-composer-input")).toBeVisible();
  page.on("request", (r) => {
    if (r.method() !== "GET" && /messages$|agent-drafts/.test(new URL(r.url()).pathname)) writes.push(r.url());
  });
  await page.getByTestId("dm-ask-ai").click();
  const ask = page.getByTestId("dm-ask");
  await ask.getByRole("button", { name: "お願い文をコピー" }).click();
  await expect(ask.getByRole("status")).toContainText("コピーしました");
  const text = await copied(page);
  expect(text).toContain(id(2));
  expect(text).toContain(SEED_AGENT.aid);
  // Named by id only: no body, subject or name goes along.
  for (const secret of [...TEXTS, "ご連絡", "taro"]) expect(text).not.toContain(secret);
  await shot(page, "p1_reply");
  const [help] = await Promise.all([page.waitForEvent("popup"), ask.getByRole("link", { name: "AI に渡る内容" }).click()]);
  await expect(help.getByText("最大 30 通まで開きます")).toBeVisible({ timeout: 15_000 });
  await help.close();

  await ask.getByRole("combobox").selectOption(id(0));
  await expect(ask.getByRole("status")).toHaveText("");
  await expect(ask).toContainText("この受信への下書きが、もう 1 件あります");
  await expect(ask.locator("textarea")).toHaveValue(new RegExp(id(0)));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(600); // the menu slides away
  await expect(ask.getByRole("button", { name: "お願い文をコピー" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await shot(page, "p1_reply_phone");
  await ask.getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByTestId("dm-ask-ai")).toBeVisible();
  await shot(page, "p1_conv_phone");
  expect(writes).toEqual([]);
});

test("the message asked about stays the same when others come in, and is picked again when it is gone", async ({ page }) => {
  await connect(page, [SEED_AGENT.aid]);
  let present = [0, 1];
  await openConversation(page, { listed: true, canWrite: true, present: () => present });
  await page.getByTestId("dm-ask-ai").click();
  const ask = page.getByTestId("dm-ask");
  const target = ask.getByRole("combobox");
  await expect(target).toHaveValue(id(1));

  present = [0, 1, 2];
  await page.getByRole("button", { name: "更新" }).first().click();
  await expect(target.locator("option")).toHaveCount(3);
  await expect(target).toHaveValue(id(1));
  await expect(ask.locator("textarea")).toHaveValue(new RegExp(id(1)));

  present = [0, 2];
  await page.getByRole("button", { name: "更新" }).first().click();
  await expect(target).toHaveValue("");
  await expect(ask.getByRole("status")).toHaveText("選んでいたメッセージが使えなくなりました。もう一度選んでください。");
  await shot(page, "ac_again");
  await expect(ask.getByRole("button", { name: "お願い文をコピー" })).toBeDisabled();
  await expect(ask.locator("textarea")).toHaveCount(0);
  await target.selectOption(id(2));
  await expect(ask.getByText("使えなくなりました")).toHaveCount(0);
  await expect(ask.locator("textarea")).toHaveValue(new RegExp(id(2)));
});

test("nothing is offered while a newer message is still being checked", async ({ page }) => {
  await connect(page, [SEED_AGENT.aid]);
  let release = () => {};
  const hold = { 2: new Promise<void>((resolve) => (release = resolve)) };
  await openConversation(page, { listed: true, canWrite: true, hold });
  await page.getByTestId("dm-ask-ai").click();
  const ask = page.getByTestId("dm-ask");
  await expect(page.getByText(TEXTS[1]).first()).toBeVisible();
  await expect(ask.getByRole("status")).toHaveText("送り主を確かめています。");
  release();
  await expect(ask.getByRole("combobox")).toHaveValue(id(2));
});

test("a sender that did not check out cannot be asked about", async ({ page }) => {
  await connect(page, [SEED_AGENT.aid]);
  // This browser cannot write for the agent; the AI on its computer still could.
  await openConversation(page);
  await expect(page.getByTestId("dm-composer-input")).toHaveCount(0);
  await page.getByTestId("dm-ask-ai").click();
  const ask = page.getByTestId("dm-ask");
  await expect(ask.getByRole("status")).toHaveText("送り主を確かめられないメッセージなので、返信は頼めません。");
  await expect(ask.getByRole("button", { name: "お願い文をコピー" })).toHaveCount(0);
  await shot(page, "p1_unsure");
});

test("without a computer the conversation offers nothing", async ({ page }) => {
  await openConversation(page, { listed: true });
  await expect(page.getByTestId("dm-ask-ai")).toHaveCount(0);
});
