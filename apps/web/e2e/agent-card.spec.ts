// The agent page (docs/49 stage 3): the card people see, how the agent works
// now, and the technical parts folded away.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const recent = () => new Date(Date.now() - 5_000).toISOString();

async function setup(page: Page, over: Record<string, unknown> = {}) {
  const patches: unknown[] = [];
  let agent: Record<string, unknown> = {
    ...SEED_AGENT,
    label: "秘書",
    auto_reply: true,
    ai_draft_only: true,
    bio: "打ち合わせの日程をお受けします。",
    devices: [{ did: "did:key:zE2EComputer", kind: "computer", label: "MacBook Air", activated_at: recent(), last_used_at: recent() }],
    ...over,
  };
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await page.route("**/api/agents", (r) => r.fulfill({ json: { agents: [agent] } }));
  await page.route(`**/api/agents/${SEED_AGENT.id}`, (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    const body = r.request().postDataJSON();
    patches.push(body);
    agent = { ...agent, ...body };
    return r.fulfill({ json: agent });
  });
  await page.route("**/api/agents/*/auto-reply-policy*", (r) =>
    r.fulfill({ json: { policy: { v: 1, default_action: "auto_accept", default_conditions: { require_contact: true }, protocols: { task_delegation: { delegate: { action: "queue_for_human" } } } }, revision: 1 } }),
  );
  const url = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
  await page.route("**/api/agent-credentials*", (r) =>
    r.fulfill({
      json: {
        credentials: [
          {
            credential_id: "c1",
            aid: SEED_AGENT.aid,
            label: "MacBook Air",
            status: "active",
            key_holder: "signer_daemon",
            activated_at: recent(),
            last_used_at: recent(),
            cloud_access: true,
            cloud_url: url,
            cloud_serving_at: recent(),
          },
        ],
      },
    }),
  );
  await page.route("**/api/oauth/grants*", (r) =>
    r.fulfill({
      json: {
        grants: [
          { id: "g1", aid: SEED_AGENT.aid, resource: url, agent_label: "秘書", client_name: "Claude", scope: ["inbox.read", "inbox.draft"], created_at: recent(), last_used_at: recent() },
        ],
      },
    }),
  );
  return patches;
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

test("the card is edited in place, and the flow says who does what", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const patches = await setup(page);
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/settings/agents");

  const step = (name: string) => page.locator(`[data-step=${name}]`);
  await expect(step("receive")).toContainText("パソコンで動作中");
  await expect(step("draft")).toContainText("Claude と接続中");
  await expect(step("send")).toContainText("あなたの確認後");
  await shot(page, "agent_dark");

  // The technical address is there, but only when asked for.
  await expect(page.getByText(SEED_AGENT.aid)).toHaveCount(0);
  await page.getByTestId("agent-details").locator("summary").first().click();
  await expect(page.getByTestId("agent-address-value")).toContainText(SEED_AGENT.aid);
  await page.getByTestId("agent-details").locator("summary").first().click();

  // What is typed shows on the card before it is saved.
  await page.getByRole("button", { name: "名刺を編集" }).click();
  await page.getByLabel("ひと言").fill("イラストのご相談もどうぞ。");
  await expect(page.locator(".ap-card p").filter({ hasText: "イラストのご相談もどうぞ。" })).toBeVisible();
  expect(patches).toEqual([]);
  await shot(page, "agent_edit");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("button", { name: "名刺を編集" })).toBeVisible();
  expect(patches).toEqual([{ label: "秘書", bio: "イラストのご相談もどうぞ。" }]);

  await page.getByRole("button", { name: "名刺を共有" }).click();
  await expect(page.getByTestId("agent-share-switch")).toHaveAttribute("aria-checked", "false");
  expect(patches).toHaveLength(1);
  await page.getByTestId("agent-share-switch").click();
  await expect(page.getByTestId("agent-share-text")).toBeVisible();
  // One card on the page, not two.
  await expect(page.getByTestId("public-agent-name")).toHaveCount(1);
  await shot(page, "agent_share");

  await page.getByTestId("agent-range").locator("summary").first().click();
  await expect(page.getByTestId("connected-ais")).toContainText("Claude");
  await shot(page, "agent_range");
});

test("links open the section they are about; a phone gets one column", async ({ page, context, baseURL }) => {
  await setup(page);
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/settings/agents?open=range");
  await expect(page.getByTestId("cloud-access-ready")).toBeVisible();
  await page.goto("/settings/agents?device=did:key:zE2EComputer");
  await expect(page.getByTestId("agent-devices-fold")).toHaveAttribute("open", "");

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/settings/agents");
  await page.getByRole("button", { name: /秘書/ }).first().click();
  await expect(page.getByTestId("agent-flow")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "agent_phone");
  await page.getByTestId("agent-flow").scrollIntoViewIfNeeded();
  await shot(page, "agent_phone2");
});

test("closed devices are not counted as seen", async ({ page, context, baseURL }) => {
  await setup(page);
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/settings/agents");
  await expect(page.getByTestId("agent-flow")).toBeVisible();
  const open = await page.getByTestId("agent-devices-fold").evaluate((el) => (el as HTMLDetailsElement).open);
  const mounted = await page.getByTestId("agent-devices-fold").locator(".af-fold-body").count();
  expect(mounted).toBe(open ? 1 : 0);
});
