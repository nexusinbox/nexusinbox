// "Sending by AI tools" in the agent settings (docs/47): the safe direction
// is one press, the other asks first and needs a recent World ID sign-in.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

async function openSettings(page: Page, agent: Record<string, unknown>, patches: unknown[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem("nexusinbox-locale", "ja");
    window.localStorage.setItem("nexusinbox-theme", "light");
  });
  await mockNexusInboxBackend(page);
  const current = { ...SEED_AGENT, ...agent } as Record<string, unknown>;
  await page.route("**/api/agents", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agents: [current] }) }),
  );
  await page.route(`**/api/agents/${SEED_AGENT.id}`, (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const body = route.request().postDataJSON() as { ai_draft_only: boolean };
    patches.push(body);
    if (!body.ai_draft_only) {
      return route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: "reauthentication_required", message: "sign in again" }),
      });
    }
    Object.assign(current, body);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(current) });
  });
  await page.goto("/settings/agents");
}

const openRange = (page: Page) => page.getByTestId("agent-range").locator("summary").click();

const computer = {
  devices: [{ did: "did:key:zE2EComputer", kind: "computer", name: "macOS", joined_at: "2026-12-01T00:00:00Z" }],
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

for (const width of [1200, 375]) {
  test(`one press makes AI tools wait for approval (${width}px)`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width, height: 1800 });
    await seedAuthSessionCookie(context, baseURL);
    const patches: unknown[] = [];
    await openSettings(page, { ...computer, ai_draft_only: false }, patches);
    // A phone shows the list first.
    if (width < 600) await page.getByRole("button", { name: /Test agent/ }).first().click();
    // Seen without opening anything: the AI can send by itself.
    await expect(page.locator("[data-step=send]")).toHaveAttribute("data-tone", "warn");
    await openRange(page);
    await expect(page.getByTestId("ai-send-direct")).toContainText("あなたに聞かずに送れます");
    await shot(page, `ai_direct_${width}`);
    await page.getByTestId("ai-send-draft-only").click();
    await expect(page.getByTestId("ai-send-draft")).toContainText("あなたが確認してから送る");
    await expect(page.locator("[data-step=send]")).toHaveAttribute("data-tone", "you");
    expect(patches).toEqual([{ ai_draft_only: true }]);

    await page.getByTestId("ai-send-change").click();
    expect(patches).toHaveLength(1);
    await shot(page, `ai_confirm_${width}`);
    await page.getByTestId("ai-send-direct-yes").click();
    await expect(page.getByTestId("reauth-notice")).toContainText("確認なしに送れるようにする操作");
    await shot(page, `ai_reauth_${width}`);
    expect(patches).toEqual([{ ai_draft_only: true }, { ai_draft_only: false }]);
    await expect(page.getByTestId("ai-send-draft")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("an agent only in the browser, or an older API, shows no such row", async ({ page, context, baseURL }) => {
  await seedAuthSessionCookie(context, baseURL);
  await openSettings(page, { devices: [], ai_draft_only: true }, []);
  await openRange(page);
  await expect(page.getByText("自動では返事をしない")).toBeVisible();
  await expect(page.getByText("AI ツールの送信")).toHaveCount(0);
  await openSettings(page, computer, []);
  await openRange(page);
  await expect(page.getByText("自動では返事をしない")).toBeVisible();
  await expect(page.getByText("AI ツールの送信")).toHaveCount(0);
});
