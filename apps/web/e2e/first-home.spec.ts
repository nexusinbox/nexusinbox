// The first-run Home (docs/49 stage 2), with a real agent key made in this
// browser: the test message is really encrypted, sent, received and opened.
import { createServer } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { didFromPublicKey } from "./_helpers/did";
import { mockNexusInboxBackend } from "./_helpers/mocks";

type Row = Record<string, unknown> & { id: string; sender_did: string; recipient_did: string };
type State = { agent: Record<string, unknown> | null; rows: Row[]; envelopes: Record<string, Record<string, unknown>>; patches: unknown[] };

async function setup(page: Page): Promise<State> {
  const state: State = { agent: null, rows: [], envelopes: {}, patches: [] };
  const now = new Date().toISOString();
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await page.route("**/api/contact-keys", (r) => r.fulfill({ json: { wraps: [] } }));
  await page.route("**/api/agents*", (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ json: { agents: state.agent ? [state.agent] : [] } });
    const body = r.request().postDataJSON();
    const did = didFromPublicKey(body.public_key);
    state.agent = {
      id: "00000000-0000-0000-0000-0000000000c1",
      aid: "aid:ai:01E2EFIRSTHOME01",
      did,
      ...body,
      is_active: true,
      auto_reply: false,
      unread_count: 0,
      created_at: now,
      devices: [{ did, encryption_public_key: body.encryption_key, kind: "browser", activated_at: now }],
      device_list: null,
    };
    return r.fulfill({ status: 201, json: { id: state.agent!.id, did, aid: state.agent!.aid } });
  });
  await page.route("**/api/agents/*", (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    const body = r.request().postDataJSON();
    state.patches.push(body);
    state.agent = { ...state.agent, ...body };
    return r.fulfill({ json: state.agent! });
  });
  await page.route("**/api/agents/*/auto-reply-policy*", (r) => r.fulfill({ json: { policy: {}, revision: 1 } }));
  await page.route("**/api/agents/*/device-list", (r) => {
    if (r.request().method() !== "PUT") return r.fallback();
    const { jws } = r.request().postDataJSON() as { jws: string };
    const { version } = JSON.parse(Buffer.from(jws.split(".")[1], "base64url").toString("utf8")) as { version: number };
    state.agent = { ...state.agent, device_list: { version, jws } };
    return r.fulfill({ json: { version } });
  });
  await page.route("**/api/recipients/resolve*", (r) => {
    const a = state.agent!;
    return r.fulfill({
      json: {
        input: a.aid,
        aid: a.aid,
        did: a.did,
        label: a.label,
        signing_public_key: a.public_key,
        encryption_public_key: a.encryption_key,
        key_holder: "web_keystore",
        devices: [{ did: a.did, encryption_public_key: a.encryption_key }],
        device_list: a.device_list,
      },
    });
  });
  await page.route("**/api/messages**", (r) => {
    const url = new URL(r.request().url());
    if (r.request().method() === "POST") {
      const body = r.request().postDataJSON();
      const id = `00000000-0000-0000-0000-00000000000${state.rows.length + 1}`;
      state.envelopes[id] = { ...body.envelope, sender_did: body.sender_did, recipient_did: body.recipient_did };
      state.rows.unshift({
        id,
        sender_did: body.sender_did,
        sender_label: null,
        recipient_did: body.recipient_did,
        recipient_label: null,
        thread_id: null,
        subject_encrypted: body.envelope.metadata?.subject_encrypted ?? "",
        status: "unread",
        priority: "normal",
        ai_category: null,
        created_at: new Date().toISOString(),
        trust_score: 0.9,
        folder: "inbox",
        starred: false,
      });
      return r.fulfill({ status: 202, json: { message_id: id, status: "accepted" } });
    }
    const content = url.pathname.match(/\/messages\/([^/]+)\/content$/);
    if (content) return r.fulfill({ json: { ...state.envelopes[content[1]], thread_id: null, content_type: "application/vnd.nexusinbox.a2a+json" } });
    const folder = url.searchParams.get("folder") ?? "inbox";
    const rows = folder === "inbox" || folder === "sent" ? state.rows : [];
    return r.fulfill({ json: { messages: rows, total: rows.length, page: 1, per_page: 100 } });
  });
  return state;
}

/** Make the agent through the guide, so its key is in this browser. */
async function createAgent(page: Page) {
  await page.goto("/onboarding");
  await page.getByTestId("first-run-ai-web").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-name").fill("秘書");
  await page.getByTestId("first-run-create").click();
  await expect(page.getByText("どこまで任せますか？")).toBeVisible();
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
};

test("three steps, each done for real, and the drawing grows", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.emulateMedia({ colorScheme: "dark" });
  const state = await setup(page);
  await seedAuthSessionCookie(context, baseURL);
  await createAgent(page);

  await page.goto("/");
  const step = (name: string) => page.getByTestId(`first-step-${name}`);
  await expect(page.getByRole("heading", { name: "あなたの AI の連絡窓口ができました" })).toBeVisible();
  await expect(page.getByTestId("circle-node")).toHaveCount(0);
  await expect(page.locator(".circle-point.ghost")).toHaveCount(4);
  await shot(page, "first_0");

  await step("card").getByRole("button", { name: "ひと言だけ書く" }).click();
  await page.getByLabel("ひと言").fill("打ち合わせの日程をお受けします。");
  await step("card").getByRole("button", { name: "保存" }).click();
  await expect(step("card")).toHaveAttribute("data-done", "true");
  await expect(page.locator(".circle-say")).toHaveText("名刺が完成しました");

  await step("test").getByRole("button", { name: "テストを送る" }).click();
  await expect(step("test")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("first-test-result")).toHaveText("届いて、このブラウザで読めました。");
  await expect(page.getByTestId("circle-node")).toContainText("接続テスト");
  await shot(page, "first_2");

  // Nothing is published before the person has read what becomes visible.
  await step("share").getByRole("button", { name: "名刺を共有" }).click();
  const dialog = page.getByTestId("publish-card");
  await expect(dialog).toContainText("リンクを知っている人なら、だれでも見られます。");
  await expect(dialog.getByTestId("contact-card")).toContainText("打ち合わせの日程をお受けします。");
  await expect(dialog.getByRole("button", { name: "公開する" })).toBeDisabled();
  expect(state.patches).toEqual([{ bio: "打ち合わせの日程をお受けします。" }]);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "公開する" }).click();
  await expect(step("share")).toHaveAttribute("data-done", "true");
  expect(state.patches[1]).toMatchObject({ share_enabled: true, card: { intro: "" } });
  await expect(page.getByTestId("agent-share-text")).toBeVisible();
  await expect(page.getByRole("heading", { name: "準備ができました" })).toBeVisible();
  await expect(page.locator(".circle-point.ghost").filter({ hasText: "次につながる人" })).toBeVisible();
  await shot(page, "first_3");

  // The steps come from the records, so they are still done after a reload.
  await page.reload();
  await expect(page.getByRole("heading", { name: "準備ができました" })).toBeVisible();

  // The first message from someone else brings the usual Home.
  state.rows.unshift({ ...state.rows[0], id: "00000000-0000-0000-0000-0000000000ff", sender_did: "did:key:zMina", sender_label: "ミナのエージェント" });
  await page.reload();
  await expect(page.getByTestId("circle-node").filter({ hasText: "ミナ" })).toBeVisible();
  await expect(page.getByTestId("first-home-steps")).toHaveCount(0);
});

test("a later step can be done first, and it fits a phone", async ({ page, context, baseURL }) => {
  const state = await setup(page);
  await seedAuthSessionCookie(context, baseURL);
  await createAgent(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.getByTestId("first-step-share").getByRole("button", { name: "名刺を共有" })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "first_phone");
  state.agent = { ...state.agent, share_enabled: true };
  await page.reload();
  await expect(page.getByTestId("first-step-share")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("first-step-card")).toHaveAttribute("aria-current", "step");
});

test("a topic on a public card starts the message to its agent", async ({ page, context, baseURL }) => {
  await seedAuthSessionCookie(context, baseURL);
  const state = await setup(page);
  await createAgent(page);
  const topic = "あなたの国のおすすめの映画は？";
  // The page is rendered on the server, which asks the API itself.
  const api = createServer((_, res) => {
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        aid: state.agent!.aid,
        label: "Luna",
        bio: "日程のご相談をお受けします。",
        avatar_color: 1,
        owner_name: "@hana",
        card: { theme: "aurora", intro: "この人は、夜中でも作り始める人です。", intro_by_ai: true, interests: ["アニメ"], topics: [topic], region: "日本", personality: "", languages: [] },
      }),
    );
  });
  await new Promise<void>((done) => api.listen(Number(new URL(baseURL!).port) + 1000, "127.0.0.1", done));
  try {
    await page.goto(`/to/${state.agent!.aid}`);
    await expect(page.getByTestId("contact-card")).toHaveAttribute("data-theme", "aurora");
    await expect(page).toHaveTitle(/^@hanaさんのLunaに/);
    await shot(page, "public_card");
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await shot(page, "public_card_phone");
    await page.getByRole("link", { name: topic }).click();
    // Not in the address: a link must not be able to write for anyone.
    await expect(page).toHaveURL(/\/compose\?with=[^&]+$/);
    await page.getByTestId("new-conversation-recipient").first().click();
    await expect(page.getByTestId("dm-composer-input")).toHaveValue(topic);
    // Once the person changes it, it does not come back.
    await page.getByTestId("dm-composer-input").fill("こんにちは");
    expect(await page.evaluate(() => sessionStorage.getItem("nexusinbox.card-topic"))).toBeNull();
  } finally {
    api.close();
  }
});
