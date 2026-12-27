// Deleting an agent that ran on a computer says what stays there, and how
// to remove it (docs/54_ask_and_cleanup_mock.html §4-5).
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const URL_ = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
const now = () => new Date().toISOString();
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
};

async function open(page: Page, connected: boolean, refuse = false) {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  let gone = false;
  await page.route("**/api/agents*", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { agents: gone ? [] : [SEED_AGENT] } }) : r.fallback()));
  await page.route(`**/api/agents/${SEED_AGENT.id}`, (r) => {
    if (r.request().method() !== "DELETE") return r.fallback();
    if (refuse) return r.fulfill({ status: 403, json: { error: "reauthentication_required", message: "x" } });
    gone = true;
    return r.fulfill({ status: 204 });
  });
  await page.route("**/api/agent-credentials*", (r) =>
    r.fulfill({
      json: {
        credentials: connected && !gone
          ? [{ credential_id: "c1", aid: SEED_AGENT.aid, label: "macOS", status: "active", key_holder: "signer_daemon", activated_at: now(), last_used_at: now(), cloud_access: true, cloud_url: URL_ }]
          : [],
      },
    }),
  );
  page.on("dialog", (d) => void d.accept());
  await page.goto("/settings/agents");
  await page.getByTestId("agent-details").locator("summary, button").first().click();
  await expect(page.getByTestId("agent-delete")).toBeVisible();
}
const remove = (page: Page) => page.getByRole("button", { name: "このエージェントを削除" }).click();

test("an agent on a computer: told before, shown how to clean up after", async ({ page, context, baseURL }) => {
  await seedAuthSessionCookie(context, baseURL);
  await open(page, true);
  await expect(page.getByTestId("agent-delete")).toContainText("つないだパソコン（macOS）のプログラムと鍵は、ここからは消せません");
  await page.getByTestId("agent-delete").scrollIntoViewIfNeeded();
  await shot(page, "ac_before");
  await remove(page);
  const cleanup = page.getByTestId("computer-cleanup");
  await expect(cleanup).toContainText(`「${SEED_AGENT.label}」を削除しました`);
  await expect(page.getByTestId("cleanup-stop")).toContainText(SEED_AGENT.aid);
  await expect(cleanup).toContainText(URL_);
  // Keys are moved to the trash by the person: no command here deletes files.
  expect(await cleanup.innerText()).not.toMatch(/\brm\b/);
  await expect(cleanup).toBeInViewport();
  await shot(page, "ac_after");
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(cleanup).toBeInViewport();
  await page.waitForTimeout(600); // the menu slides away
  await shot(page, "ac_after_phone");
  await cleanup.getByRole("button", { name: "閉じる" }).click();
  await expect(cleanup).toHaveCount(0);
});

test("nothing about computers when none was connected", async ({ page, context, baseURL }) => {
  await seedAuthSessionCookie(context, baseURL);
  await open(page, false);
  await expect(page.getByTestId("agent-delete")).not.toContainText("パソコン");
  await remove(page);
  await expect(page.locator(".empty-state").first()).toBeVisible();
  await expect(page.getByTestId("computer-cleanup")).toHaveCount(0);
});

test("no cleanup is shown when the agent was not deleted", async ({ page, context, baseURL }) => {
  await seedAuthSessionCookie(context, baseURL);
  await open(page, true, true);
  await remove(page);
  await expect(page.getByTestId("reauth-notice")).toBeVisible();
  await expect(page.getByTestId("computer-cleanup")).toHaveCount(0);
});
