// Home's drawing shows what is really going on with each person (docs/49).
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const row = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-0000-0000-0000000000f${n}`,
  sender_did: `did:key:zE2ELiving${n}`,
  sender_label: `${name}のエージェント`,
  recipient_did: SEED_AGENT.did,
  recipient_label: SEED_AGENT.label,
  thread_id: null,
  subject_encrypted: "x",
  storage_ref: `byos://localfs/living-${n}.bin`,
  status: "read",
  priority: "normal",
  ai_category: null,
  created_at: ago(300),
  trust_score: 0.9,
  folder: "inbox",
  starred: false,
  ...over,
});

const held = row(0, "ミナ", { folder: "pending_approval", status: "unread" });
const inbox = [
  row(1, "ケン", { status: "unread", created_at: ago(1), auto_reply_decision: "auto_accept", auto_reply_claimed_at: ago(0.3) }),
  row(2, "ソラ", {
    created_at: ago(200),
    auto_reply_decision: "auto_accept",
    auto_reply_claimed_at: ago(199),
    auto_reply_sent_at: ago(199),
    auto_reply_message_id: "00000000-0000-0000-0000-00000000aa02",
  }),
  row(3, "ユイ", { status: "unread" }),
  row(4, "レン", { created_at: ago(60 * 24 * 60) }),
];

async function shot(page: Page, name: string) {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(context, baseURL);
  await page.route("**/api/messages?**", (route) => {
    const folder = new URL(route.request().url()).searchParams.get("folder");
    const messages = folder === "pending_approval" ? [held] : folder === "sent" ? [] : inbox;
    return route.fulfill({ json: { messages, total: messages.length, page: 1, per_page: 100 } });
  });
  await page.route("**/api/contact-keys", (route) => route.fulfill({ json: { wraps: [] } }));
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
});

const person = (page: Page, name: string) => page.getByTestId("circle-node").filter({ hasText: name });

test("each person shows one state, from the records", async ({ page }) => {
  const changed: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.url().includes("/api/messages")) changed.push(r.url());
    if (/\/messages\/[^/]+\/content/.test(r.url())) changed.push(r.url());
  });
  await page.goto("/");
  await expect(page.getByTestId("circle-node")).toHaveCount(5);
  await expect(person(page, "ミナ")).toHaveAttribute("data-mark", "wait");
  await expect(person(page, "ミナ")).toContainText("判断待ち");
  await expect(person(page, "ケン")).toHaveAttribute("data-mark", "out");
  await expect(person(page, "ケン")).toContainText("AI が返信中");
  await expect(person(page, "ソラ")).toHaveAttribute("data-mark", "done");
  await expect(person(page, "ユイ")).toHaveAttribute("data-mark", "unread");
  await expect(person(page, "レン")).toHaveAttribute("data-mark", "quiet");
  await expect(page.locator(".circle-light")).toHaveCount(1);
  // It really travels: out from the middle, towards the person.
  const light = () => page.locator(".circle-light").evaluate((el) => el.getBoundingClientRect().x);
  const seen = new Set<number>();
  await expect.poll(async () => seen.add(Math.round(await light())).size).toBeGreaterThan(2);
  // Being unregistered is a dotted ring, not a warning on everyone.
  await expect(page.locator(".circle-point i.warn")).toHaveCount(0);
  await expect(page.getByTestId("circle-legend")).toContainText("あなたの判断待ち");
  await page.emulateMedia({ colorScheme: "dark" });
  if (process.env.SHOT_DIR) await page.waitForTimeout(1_300);
  await shot(page, "living_dark");
  // Looking at the drawing opens nothing and marks nothing read.
  expect(changed).toEqual([]);
});

test("the person who waits opens their row in the list", async ({ page }) => {
  await page.goto("/");
  await person(page, "ミナ").click();
  const item = page.getByTestId("home-attention-row");
  await expect(item).toContainText("ミナのエージェント");
  await expect(item).toContainText("まだ登録していない相手です。");
  await expect(item.getByRole("button", { name: "受け取る" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await shot(page, "living_open");
});

test("no travelling light for those who ask for less motion, and it fits a phone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(person(page, "ケン")).toContainText("AI が返信中");
  await expect(page.locator(".circle-light")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "living_phone_light");
  await page.setViewportSize({ width: 1280, height: 860 });
  await shot(page, "living_light");
});
