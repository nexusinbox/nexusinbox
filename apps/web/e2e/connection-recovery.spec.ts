// docs/57 P1: after a stopped connection is put right, the page says so and
// helps to check that the AI can be used, one thing at a time.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { createAgent, mockOwnAgent, OWN_AID } from "./_helpers/own-agent";

const DAY = 86_400_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const URL_ = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
const GRANT = {
  id: "g1", aid: OWN_AID, resource: URL_, credential_id: "c1", agent_label: "秘書", client_name: "Muse",
  scope: ["inbox.read", "inbox.draft"], created_at: at(-DAY), last_used_at: at(-DAY), renew_by: at(20 * DAY),
};
const ENDED = { id: "e1", aid: OWN_AID, agent_label: "秘書", client_name: "Muse", reason: "idle", ended_at: at(-DAY) };
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

async function setup(page: Page, over: { grants?: object[]; ended?: object[]; seen?: number; serving?: number } = {}) {
  const link = { grants: [GRANT] as object[], ended: [] as object[], seen: 0, serving: 0, broken: false, ...over };
  const state = await mockOwnAgent(page);
  await page.route("**/api/agent-credentials*", (r) =>
    r.fulfill({
      json: {
        credentials: [
          { credential_id: "c1", aid: OWN_AID, label: "MacBook", status: "active", key_holder: "signer_daemon", last_used_at: at(-link.seen), cloud_access: true, cloud_url: URL_, cloud_serving_at: at(-link.serving) },
        ],
      },
    }),
  );
  await page.route("**/api/oauth/grants*", (r) =>
    link.broken ? r.fulfill({ status: 500, json: {} }) : r.fulfill({ json: { grants: link.grants, ended: link.ended } }),
  );
  await createAgent(page);
  await page.goto("/settings/agents?open=ai");
  const list = page.getByTestId("connected-ais");
  await expect(list).toBeVisible();
  return { state, link, list, recheck: () => page.getByTestId("connected-ais-recheck").click() };
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedAuthSessionCookie(context, baseURL);
});

test("a computer that comes back is said so once the AI can reach it, and the AI reads one message", async ({ page }) => {
  const { state, link, list, recheck } = await setup(page, { seen: 3 * 3_600_000, serving: 3 * 3_600_000 });
  await expect(list).toContainText("この表示が自動で変わります");
  await expect(list.getByRole("button", { name: "使えるか確かめる" })).toHaveCount(0);

  link.seen = 0;
  await recheck();
  await expect(list).toContainText("あと 1 分ほどかかります");
  await expect(list.getByRole("button", { name: "使えるか確かめる" })).toHaveCount(0);
  link.serving = 0;
  await recheck();
  await expect(list).toContainText("また通信できるようになりました");
  await shot(page, "rec_fixed");
  await list.getByRole("button", { name: "使えるか確かめる" }).click();

  const check = page.getByTestId("connection-check");
  await check.getByTestId("check-ask-connection").getByRole("button").click();
  const first = await page.evaluate(() => navigator.clipboard.readText());
  expect(first).toContain(OWN_AID);
  expect(first).not.toContain("read_message");
  await shot(page, "rec_step1");
  // Nothing was sent for that.
  expect(state.rows).toHaveLength(0);
  await check.getByRole("button", { name: "受信箱が一致した" }).click();
  await check.getByRole("button", { name: "テストを送る" }).click();

  const word = check.getByTestId("check-word");
  await expect(word).toHaveText(/^[A-HJ-NP-Z2-9]{6}$/);
  const firstWord = await word.innerText();
  await check.getByTestId("check-ask-read").getByRole("button").click();
  const ask = await page.evaluate(() => navigator.clipboard.readText());
  expect(ask).toContain(state.rows[0].id);
  expect(ask).not.toContain(firstWord);
  await shot(page, "rec_word");

  // A failed look at the connection keeps the word being compared.
  link.broken = true;
  await recheck();
  await expect(list.getByRole("alert")).toBeVisible();
  await expect(word).toHaveText(firstWord);
  link.broken = false;
  await recheck();

  await check.getByRole("button", { name: "一致した" }).click();
  await expect(check).toContainText("Muse は、受信箱を読めます。");
  await expect(check.getByTestId("check-missed")).toContainText("新しい 5 通まで");
  await check.getByTestId("check-missed").getByRole("button").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("「新着 0 件」とは言わないでください");
  await shot(page, "rec_same");

  // A new test forgets the result, and uses another word.
  await check.getByRole("button", { name: "新しいテストを送る" }).click();
  await expect(word).toBeVisible();
  await expect(check).not.toContainText("受信箱を読めます");
  expect(await word.innerText()).not.toBe(firstWord);
  expect(state.rows).toHaveLength(2);
  const second = await word.innerText();

  // An ordinary message, encrypted: not a request to decide on, and it opens here.
  expect(Object.values(state.contentTypes)).toEqual(["text/plain", "text/plain"]);
  expect(JSON.stringify(state.envelopes)).not.toContain(second);
  await page.goto(`/conversations?with=${encodeURIComponent(state.agent!.did as string)}`);
  await expect(page.getByText(`合言葉: ${second}`).first()).toBeVisible();
});

test("an app allowed again is noticed without a press", async ({ page }) => {
  const { link, list } = await setup(page, { grants: [], ended: [ENDED] });
  await expect(list.getByTestId("reconnect-url")).toContainText(URL_);
  await page.evaluate(() => document.fonts.ready);
  await expect(list).toContainText("Muse からの許可を待っています");
  await shot(page, "rec_ended");
  link.grants = [{ ...GRANT, id: "g2" }];
  link.ended = [];
  await expect(list).toContainText("Muse を、つなぎ直しました。", { timeout: 15_000 });
  await expect(list).toContainText("できること: 読む・下書き（送信はできません）");
});

test("each answer leads to one next thing, on a phone in English too", async ({ page }) => {
  const { state, list } = await setup(page);
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "en"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/settings/agents?agent=${encodeURIComponent(state.agent!.did as string)}&open=ai`);
  await list.getByRole("button", { name: "Check that it works" }).click();
  const check = page.getByTestId("connection-check");
  for (const [answer, says] of [
    ["It has no NexusInbox tools", "Allowing it again does not fix this."],
    ["It could not check just now", "There is no need to connect it again."],
    ["Another inbox, or it needs permission", URL_],
  ]) {
    await check.getByRole("button", { name: answer }).click();
    await expect(check).toContainText(says);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await shot(page, `rec_en_${answer.slice(0, 7).trim().replace(/ /g, "_")}`);
    await check.getByRole("button", { name: "Try again" }).click();
  }
  await check.getByRole("button", { name: "Close" }).click();
  await expect(check).toHaveCount(0);
  expect(state.rows).toHaveLength(0);
});

test("a browser without the key checks only the connection", async ({ page }) => {
  const { state, list } = await setup(page);
  const did = "did:key:z6MkotherDeviceNotInThisBrowser";
  state.agent = { ...state.agent, did, dids: [did], devices: [{ did, encryption_public_key: "x", kind: "computer", activated_at: at(0) }], device_list: null };
  await page.reload();
  await list.getByRole("button", { name: "使えるか確かめる" }).click();
  const check = page.getByTestId("connection-check");
  await check.getByRole("button", { name: "受信箱が一致した" }).click();
  await expect(check).toContainText("鍵がこのブラウザにないので");
  await expect(check.getByRole("button", { name: "テストを送る" })).toHaveCount(0);
  await expect(check.getByTestId("check-needs-me")).toBeVisible();
});

test("a failed new test keeps nothing of the last one", async ({ page }) => {
  const { list } = await setup(page);
  await list.getByRole("button", { name: "使えるか確かめる" }).click();
  const check = page.getByTestId("connection-check");
  await check.getByRole("button", { name: "受信箱が一致した" }).click();
  await check.getByRole("button", { name: "テストを送る" }).click();
  await check.getByRole("button", { name: "違う・読めない" }).click();
  await expect(check).toContainText("まだ確かめられていません。");
  await page.route("**/api/recipients/resolve*", (r) => r.fulfill({ status: 500, json: { error: "internal", message: "down" } }));
  await check.getByRole("button", { name: "新しいテストを送る" }).click();
  await expect(check.getByRole("alert")).toBeVisible();
  await expect(check.getByTestId("check-word")).toHaveCount(0);
});

test("a computer that comes back is said so with the check open too", async ({ page }) => {
  const { link, list, recheck } = await setup(page);
  await list.getByRole("button", { name: "使えるか確かめる" }).click();
  await expect(page.getByTestId("connection-check")).toBeVisible();
  link.seen = link.serving = 3 * 3_600_000;
  await recheck();
  await expect(list).toContainText("パソコンと通信できていません");
  link.seen = link.serving = 0;
  await recheck();
  await expect(list).toContainText("また通信できるようになりました");
  await expect(page.getByTestId("connection-check")).toBeVisible();
  await shot(page, "rec_fixed_open");
});

test("opened while AI apps cannot reach a running computer, it does not say usable", async ({ page }) => {
  const { link, list, recheck } = await setup(page, { serving: 3 * 60_000 });
  await expect(list).toContainText("AI からはまだ届きません");
  await expect(list).not.toContainText("使えるか確かめる");
  await expect(list.locator(".conn-state")).not.toContainText("使えます");
  await list.getByText("AI からはまだ届きません").scrollIntoViewIfNeeded();
  await shot(page, "rec_unreachable");
  link.serving = 0;
  await recheck();
  await expect(list.locator(".conn-state")).toHaveText("使えます");
  await expect(list.getByRole("button", { name: "使えるか確かめる" })).toBeVisible();
});
