// Coming back to a setup (docs/54, mock 54_return_to_setup_mock.html): a
// World ID check asked for while connecting returns to the same step, and
// Home leads back to a setup left halfway.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";
import { createAgent, mockOwnAgent, OWN_AID } from "./_helpers/own-agent";

const MCP = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
const now = () => new Date().toISOString();
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
};
const computer = (aid: string, id: string, over: object = {}) => ({
  credential_id: id, aid, label: "MacBook Air", status: "active", key_holder: "signer_daemon", activated_at: now(), last_used_at: now(), cloud_access: false, cloud_url: null, ...over,
});
const computers = (page: Page, list: () => object[]) =>
  page.route("**/api/agent-credentials*", (r) => r.fulfill({ json: { credentials: list() } }));
const grants = (page: Page, list: object[]) => page.route("**/api/oauth/grants*", (r) => r.fulfill({ json: { grants: list } }));

test("the World ID check while connecting comes back to the same computer and step", async ({ page, context, baseURL }) => {
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await computers(page, () => [
    computer(OWN_AID, "c-new", { label: "Mac mini" }),
    computer(OWN_AID, "c-old", { activated_at: "2026-01-02T00:00:00Z" }),
  ]);
  await grants(page, []);
  const asked: string[] = [];
  await page.route("**/api/agent-credentials/*/cloud-access", (r) => {
    asked.push(r.request().url());
    return r.fulfill({ status: 403, json: { error: "reauthentication_required", message: "sign in again" } });
  });
  await createAgent(page);
  await page.goto(`/onboarding?agent=${state.agent!.id}&ai=claude_code`);
  await page.getByRole("button", { name: "続ける" }).click();
  await page.getByTestId("first-run-pc").selectOption("c-old");
  await expect(page.getByText("World ID で確かめました")).toHaveCount(0);
  await page.getByTestId("first-run-cloud-on").click();
  await page.getByTestId("reauth-notice").getByRole("link").click();

  const check = page.getByTestId("login-recheck");
  await expect(check.getByRole("heading")).toHaveText("World ID で、もう一度確かめます");
  await expect(check).toContainText("ログアウトはしていません");
  await expect(page.getByText("使い始める")).toHaveCount(0);
  await shot(page, "rt_check");
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await shot(page, "rt_check_phone");
  await page.setViewportSize({ width: 1280, height: 720 });

  // Going back without checking claims nothing.
  const next = new URL(page.url()).searchParams.get("next")!;
  await expect(check.getByRole("link", { name: "確かめずに戻る" })).toHaveAttribute("href", next.replace("&checked=1", ""));
  expect(next).toContain("&checked=1");

  // What a finished check does: go to `next`.
  await page.goto(next);
  await expect(page.getByTestId("first-run-connect")).toContainText("World ID で確かめました。続けて押してください");
  await expect(page.getByTestId("first-run-pc")).toHaveValue("c-old");
  await expect(page).not.toHaveURL(/checked=1/);
  await shot(page, "rt_checked");
  expect(asked).toHaveLength(1); // nothing is turned on by itself
  await page.getByTestId("first-run-cloud-on").click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[1]).toContain("c-old");
  await expect(page.getByText("World ID で確かめました")).toHaveCount(0);
});

test("an ordinary sign-in page is unchanged", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByTestId("login-cta")).toBeVisible();
  await expect(page.getByTestId("login-recheck")).toHaveCount(0);
});

test.describe("Home", () => {
  test.beforeEach(async ({ page, context, baseURL }) => {
    await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
    await mockNexusInboxBackend(page);
    await seedAuthSessionCookie(context, baseURL);
  });
  const to = new RegExp(`^/onboarding\\?agent=${SEED_AGENT.id}&ai=claude_code$`);

  test("opens the way back when cloud AIs are on but none is allowed", async ({ page }) => {
    await computers(page, () => [computer(SEED_AGENT.aid, "c1", { cloud_access: true, cloud_url: MCP })]);
    await grants(page, []);
    await page.goto("/");
    const left = page.getByTestId("ask-continue");
    await expect(left).toBeVisible();
    await expect(left.getByRole("link", { name: "設定の続きを開く" })).toHaveAttribute("href", to);
    await expect(page.getByTestId("ask-needs-me")).toHaveCount(0);
    await left.scrollIntoViewIfNeeded();
    await shot(page, "rt_home");
  });

  test("lets the person pick which of several setups to go on with", async ({ page }) => {
    const other = { ...SEED_AGENT, id: "00000000-0000-0000-0000-000000000aa2", did: "did:key:zE2EAGENTWORK02", aid: "aid:ai:01E2EWORKAGENT02", label: "仕事用" };
    await page.route("**/api/agents*", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { agents: [SEED_AGENT, other] } }) : r.fallback()));
    await computers(page, () => [SEED_AGENT.aid, other.aid].map((aid, n) => computer(aid, `c${n}`, { cloud_access: true })));
    await grants(page, []);
    await page.goto("/");
    const left = page.getByTestId("ask-continue");
    await expect(left.getByRole("button", { name: "設定の続きを開く" })).toBeDisabled();
    await left.getByRole("combobox").selectOption({ label: "仕事用" });
    await expect(left.getByRole("link", { name: "設定の続きを開く" })).toHaveAttribute("href", `/onboarding?agent=${other.id}&ai=claude_code`);
    await left.scrollIntoViewIfNeeded();
    await shot(page, "ac_several");
  });

  test("keeps the request, with a small way back, when it cannot tell", async ({ page }) => {
    await computers(page, () => [computer(SEED_AGENT.aid, "c1")]);
    await grants(page, []);
    await page.goto("/");
    await page.locator("summary").filter({ hasText: "普段の AI に頼む" }).click();
    const ask = page.getByTestId("ask-needs-me");
    await expect(ask.getByRole("button", { name: "お願い文をコピー" })).toBeEnabled();
    await expect(ask.getByRole("link", { name: "設定の続きを開く" })).toHaveAttribute("href", to);
    await shot(page, "rt_home_small");
  });

  for (const [name, reply] of [
    ["an AI is allowed", { json: { grants: [{ id: "g1", aid: SEED_AGENT.aid, resource: MCP, agent_label: "", client_name: "Muse", scope: [], created_at: now(), last_used_at: now() }] } }],
    ["permissions could not be read", { status: 500, json: { error: "x", message: "x" } }],
  ] as const) {
    test(`says nothing about setup when ${name}`, async ({ page }) => {
      await computers(page, () => [computer(SEED_AGENT.aid, "c1", { cloud_access: true, cloud_url: MCP })]);
      await page.route("**/api/oauth/grants*", (r) => r.fulfill(reply));
      await page.goto("/");
      const fold = page.locator("summary").filter({ hasText: "普段の AI に頼む" });
      await fold.click();
      await expect(page.getByTestId("ask-needs-me")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("link", { name: "設定の続きを開く" })).toHaveCount(0);
    });
  }
});
