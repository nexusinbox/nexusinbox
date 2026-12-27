// The test one's own AI reads (docs/54 §2): the request names that one
// message, its code word is compared by the person, and a new test forgets
// what was found with the last one.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockOwnAgent, OWN_AID } from "./_helpers/own-agent";

const URL_ = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
const now = () => new Date().toISOString();
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
};

/** Connected, but not allowed yet; `grant` can be changed while the page is open. */
async function toTestStep(page: Page, grant: { id: string | null }) {
  await page.route("**/api/agent-credentials*", (r) =>
    r.fulfill({
      json: {
        credentials: [
          { credential_id: "c1", aid: OWN_AID, label: "MacBook Air", status: "active", key_holder: "signer_daemon", activated_at: now(), last_used_at: now(), cloud_access: true, cloud_url: URL_, cloud_serving_at: now() },
        ],
      },
    }),
  );
  await page.route("**/api/oauth/grants*", (r) =>
    r.fulfill({
      json: { grants: grant.id ? [{ id: grant.id, aid: OWN_AID, resource: URL_, agent_label: "秘書", client_name: "Claude Code", scope: [], created_at: now(), last_used_at: now() }] : [] },
    }),
  );
  await page.goto("/onboarding");
  await page.getByTestId("first-run-ai-claude-code").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-name").fill("秘書");
  await page.getByTestId("first-run-create").click();
  await expect(page.getByTestId("first-run-ask-add")).toBeVisible();
  await shot(page, "ask_add");
  await page.getByTestId("first-run-connect-later").click();
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run-send-test")).toBeVisible();
}

test("the AI reads the one test, and a new test starts over", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await toTestStepAllowed(page, { id: null });

  await expect(page.getByTestId("first-run-ask-read")).toHaveCount(0);
  await page.getByTestId("first-run-send-test").click();
  const word = page.getByTestId("first-run-word");
  await expect(word).toHaveText(/^[A-HJ-NP-Z2-9]{6}$/);
  const first = await word.innerText();
  const ask = page.getByTestId("first-run-ask-read");
  await ask.getByRole("button").click();
  await expect(ask.getByRole("status")).toHaveText("コピーしました。いつもの AI に貼り付けてください。");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(state.rows[0].id);
  expect(copied).toContain(OWN_AID);
  expect(copied).not.toContain(first);
  // Copying is not reading.
  await expect(page.getByTestId("first-run-next")).toHaveText("あとで確かめる");
  await shot(page, "ask_read");

  await page.getByTestId("first-run-word-other").click();
  await expect(page.getByText("まだ確かめられていません。次の順に確かめてください。")).toBeVisible();
  await shot(page, "ask_other");
  await page.getByTestId("first-run-send-new").click();
  await expect(word).toBeVisible();
  expect(await word.innerText()).not.toBe(first);
  expect(state.rows).toHaveLength(2);
  await expect(ask.getByRole("status")).toHaveText("");
  await expect(ask.locator("textarea")).toHaveValue(new RegExp(state.rows[0].id));

  const second = await word.innerText();
  await page.getByTestId("first-run-word-same").click();
  await page.getByTestId("first-run-next").click();
  const done = page.getByTestId("first-run-done");
  await expect(done).toContainText("合言葉が一致しました（あなたが確認）");
  await expect(done.getByTestId("first-run-send-new")).toHaveCount(0);
  await expect(done.locator("textarea, blockquote")).toHaveCount(0);
  await shot(page, "ask_done");

  // The word is in the message itself, which only its keys open.
  expect(JSON.stringify(state.envelopes)).not.toContain(second);
  await page.goto(`/conversations?with=${encodeURIComponent(state.agent!.did as string)}`);
  await expect(page.getByText(`合言葉: ${second}`).first()).toBeVisible();
});

/** Not allowed at first, then allowed, as when the person allows it in Claude Code. */
async function toTestStepAllowed(page: Page, grant: { id: string | null }) {
  await toTestStep(page, grant);
  // Without permission the test is for the browser alone.
  await page.getByRole("button", { name: "戻る" }).click();
  await page.getByRole("button", { name: "戻る" }).click();
  grant.id = "g1";
  await expect(page.getByTestId("first-run-granted")).toBeVisible({ timeout: 15_000 });
  await shot(page, "ask_granted");
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-next").click();
}

test("without permission there is nothing to ask, and a test from before it does not count", async ({ page, context, baseURL }) => {
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  const grant: { id: string | null } = { id: null };
  await toTestStep(page, grant);
  await page.getByTestId("first-run-send-test").click();
  await expect(page.getByText("このブラウザで開けました")).toBeVisible();
  await expect(page.getByTestId("first-run-word")).toHaveCount(0);
  await expect(page.getByTestId("first-run-next")).toHaveText("次へ");

  await page.getByRole("button", { name: "戻る" }).click();
  await page.getByRole("button", { name: "戻る" }).click();
  grant.id = "g1";
  await expect(page.getByTestId("first-run-granted")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run-send-test")).toBeVisible();

  // Skipping still reaches the end, unconfirmed, and a test can be sent from there.
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run-done")).toContainText("まだ確かめていません");
  await page.getByTestId("first-run-send-new").click();
  await expect(page.getByTestId("first-run-word")).toBeVisible();
  expect(state.rows).toHaveLength(2);
});

test("on a narrow screen, a refused copy opens the text, and a failed new test keeps nothing", async ({ page, context, baseURL }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) } });
  });
  await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await toTestStepAllowed(page, { id: null });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByTestId("first-run-send-test").click();
  const ask = page.getByTestId("first-run-ask-read");
  await ask.getByRole("button").click();
  await expect(ask.getByRole("status")).toHaveText("コピーできませんでした。下の文を選んでコピーしてください。");
  await expect(ask.locator("textarea")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await shot(page, "ask_narrow");

  await page.getByTestId("first-run-word-other").click();
  await page.route("**/api/messages", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 500, json: { error: "x" } }) : r.fallback()));
  await page.getByTestId("first-run-send-new").click();
  await expect(page.getByTestId("first-run-send-test")).toHaveText("もう一度送る");
  await expect(page.getByTestId("first-run-word")).toHaveCount(0);
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run-done")).toContainText("まだ確かめていません");
});
