// docs/57 step 3: when an AI app's connection runs out, why it stopped, and
// what to do, on the agent page, on Home and on the consent page.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const DAY = 86_400_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const URL_ = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
const grant = (over: object = {}) => ({
  id: "g1",
  aid: SEED_AGENT.aid,
  resource: URL_,
  credential_id: "c1",
  agent_label: "秘書",
  client_name: "Muse",
  scope: ["inbox.read", "inbox.draft"],
  created_at: at(-20 * DAY),
  last_used_at: at(-3 * DAY),
  renew_by: at(20 * DAY),
  ...over,
});
const ended = (reason: string, over: object = {}) => ({
  id: "e1",
  aid: SEED_AGENT.aid,
  agent_label: "秘書",
  client_name: "Muse",
  reason,
  ended_at: at(-DAY),
  ...over,
});

type State = { grants: object[]; ended: object[]; seenMsAgo: number; cloud: boolean; broken: boolean };

async function setup(page: Page, over: Partial<State> = {}) {
  const state: State = { grants: [], ended: [], seenMsAgo: 5_000, cloud: true, broken: false, ...over };
  const calls: string[] = [];
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await page.route("**/api/agents", (r) => r.fulfill({ json: { agents: [{ ...SEED_AGENT, label: "秘書", auto_reply: true }] } }));
  await page.route("**/api/agent-credentials*", (r) =>
    r.fulfill({
      json: {
        credentials: [
          {
            credential_id: "c1",
            aid: SEED_AGENT.aid,
            label: "MacBook",
            status: "active",
            key_holder: "signer_daemon",
            last_used_at: at(-state.seenMsAgo),
            cloud_access: state.cloud,
            cloud_url: URL_,
            cloud_serving_at: at(-state.seenMsAgo),
          },
        ],
      },
    }),
  );
  await page.route("**/api/oauth/grants**", (r) => {
    const req = r.request();
    if (req.method() !== "GET") {
      calls.push(`${req.method()} ${new URL(req.url()).pathname}`);
      if (req.method() === "POST") state.ended = [];
      return r.fulfill({ status: 204 });
    }
    return state.broken
      ? r.fulfill({ status: 500, json: { error: "internal", message: "down" } })
      : r.fulfill({ json: { grants: state.grants, ended: state.ended } });
  });
  return { state, calls };
}

const open = async (page: Page) => {
  await page.goto("/settings/agents?open=range");
  return page.getByTestId("connected-ais");
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
};

test.beforeEach(async ({ context, baseURL }) => seedAuthSessionCookie(context, baseURL));

test("a working connection is one line; the rest is under details", async ({ page }) => {
  const { calls } = await setup(page, { grants: [grant(), grant({ id: "g2", client_name: "Claude", scope: ["inbox.read"] })] });
  const list = await open(page);
  await expect(list.getByText("使えます")).toHaveCount(2);
  const muse = list.getByTestId("connected-ai").first();
  await expect(muse.getByRole("button", { name: "この AI を切る" })).toBeHidden();
  await muse.getByText("くわしく").click();
  await expect(muse).toContainText("MacBook");
  await expect(muse).toContainText("このまま使わなければ");
  await shot(page, "conn_ok");
  await muse.getByRole("button", { name: "この AI を切る" }).click();
  await expect(list.getByText("Muse を切りました。")).toBeVisible();
  expect(calls).toEqual(["DELETE /api/oauth/grants/g1"]);

  await page.goto("/");
  await expect(page.getByTestId("home-status")).toBeVisible();
  await expect(page.locator("[data-testid^=connection-notice]")).toHaveCount(0);
});

test("a connection about to run out is said on Home too, and after use it is not", async ({ page }) => {
  const { state } = await setup(page, { grants: [grant({ renew_by: at(5 * DAY - 60_000) })] });
  await page.goto("/");
  const notice = page.getByTestId("connection-notice-expiring");
  await expect(notice).toContainText("Muse の接続が、あと 5 日で切れます");
  await shot(page, "conn_home_expiring");
  await notice.getByRole("link").click();
  const list = page.getByTestId("connected-ais");
  await expect(list).toContainText("あと 5 日使わなければ、接続が切れます");
  await expect(list.getByTestId("connected-ai")).toBeInViewport({ ratio: 1 });

  state.grants = [grant({ renew_by: at(30 * DAY) })];
  await page.getByTestId("connected-ais-recheck").click();
  await expect(list).toContainText("使えます");
  await expect(list).not.toContainText("あと 5 日");
});

test("a stopped computer: what to check, and no reconnecting", async ({ page }) => {
  const { state } = await setup(page, { grants: [grant()], seenMsAgo: 3 * 3_600_000 });
  await page.emulateMedia({ colorScheme: "dark" });
  const list = await open(page);
  await expect(list).toContainText("パソコンと通信できていません（最後は 3 時間前）");
  await expect(list).toContainText("つなぎ直しは要りません");
  await list.scrollIntoViewIfNeeded();
  await shot(page, "conn_silent_dark");
  await expect(list.getByTestId("reconnect-url")).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByTestId("connection-notice-silent")).toContainText("動き出すまで、Muse は「秘書」を読めません。");

  // A short sleep is not worth a notice on Home.
  state.seenMsAgo = 10 * 60_000;
  await page.reload();
  await expect(page.getByTestId("home-status")).toContainText("10 分前");
  await expect(page.getByTestId("connection-notice-silent")).toHaveCount(0);
});

test("an ended connection says why; closing that touches nothing else", async ({ page }) => {
  const { calls } = await setup(page, { grants: [grant({ id: "g2", client_name: "Claude" })], ended: [ended("idle")] });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.getByTestId("connection-notice-ended")).toContainText("30 日使われなかったので、接続が切れました。");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "conn_home_phone");
  await page.getByTestId("connection-notice-ended").getByRole("link").click();
  const list = page.getByTestId("connected-ais");
  await expect(list.getByTestId("reconnect-url")).toContainText(URL_);
  await expect(list).toContainText("つなぐ先が「秘書」か確かめて「許可する」を押す");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "conn_ended_phone");
  await list.getByRole("button", { name: "お知らせを閉じる" }).click();
  await expect(list.getByTestId("ended-ai")).toHaveCount(0);
  await expect(list).toContainText("Claude");
  expect(calls).toEqual(["POST /api/oauth/grants/e1/dismiss"]);
});

test("a failed check is not shown as no connection, nor as working", async ({ page }) => {
  const { state } = await setup(page, { grants: [grant()] });
  const list = await open(page);
  await expect(list).toContainText("使えます");
  state.broken = true;
  await page.getByTestId("connected-ais-recheck").click();
  await expect(list.getByRole("alert")).toContainText("確認できませんでした");
  await expect(list).toContainText(/いまの状態は分かりません（.+ は「使えます」）/);
  await expect(list).toContainText("Muse");
  await shot(page, "conn_failed");

  // From the start, and with the list folded.
  await page.goto("/settings/agents");
  await expect(page.getByTestId("agent-status").getByRole("alert")).toContainText("確認できませんでした");
  await expect(page.getByText("つながっている AI はありません。")).toHaveCount(0);
  state.broken = false;
  await page.getByTestId("agent-status").getByRole("button", { name: "もう一度確認" }).click();
  await expect(page.getByTestId("agent-status").getByRole("alert")).toHaveCount(0);
});

test("in English, at phone width", async ({ page }) => {
  await setup(page, { grants: [grant({ renew_by: at(DAY - 60_000) })], ended: [ended("reuse", { client_name: "Claude" })] });
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "en"));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.getByTestId("connection-notice-expiring")).toContainText("Muse's connection ends in 1 day(s)");
  await page.getByTestId("connection-notice-expiring").getByRole("link").click();
  const list = page.getByTestId("connected-ais");
  await expect(list).toContainText("Stopped for safety");
  await list.getByText("Details").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await list.scrollIntoViewIfNeeded();
  await shot(page, "conn_en_phone");
});

test("cloud AIs turned off is not a connection problem", async ({ page }) => {
  await setup(page, { cloud: false });
  await expect(await open(page)).toContainText("クラウドの AI を使わない設定です。");
});

test("the consent page says the current connection keeps working", async ({ page }) => {
  await setup(page);
  let current: string[] | null = ["inbox.read", "inbox.draft"];
  await page.route("**/api/oauth/authorize/info**", (r) =>
    r.fulfill({
      json: {
        client_name: "Muse",
        client_id: "x",
        client_kind: "registered",
        redirect_host: "muse.example",
        agent_label: "秘書",
        device_label: "MacBook",
        aid: SEED_AGENT.aid,
        scope: ["inbox.read"],
        current_scope: current,
      },
    }),
  );
  await page.goto("/oauth/authorize?response_type=code&client_id=x");
  await expect(page.getByTestId("oauth-replaces")).toContainText("いまの Muse の接続（読む・下書き）は、切り替わるまで使えます。");
  await shot(page, "conn_consent");
  current = null;
  await page.reload();
  await expect(page.getByTestId("oauth-consent")).toBeVisible();
  await expect(page.getByTestId("oauth-replaces")).toHaveCount(0);
});
