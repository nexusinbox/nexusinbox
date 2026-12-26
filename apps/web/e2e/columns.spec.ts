// The menu folds to icons, and the columns can be dragged (saved in this browser).
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const people = ["ミナ", "ケン", "ソラ", "ユイ"];
const messages = people.map((name, i) => ({
  id: `00000000-0000-0000-0000-0000000000e${i}`,
  sender_did: `did:key:zE2EColumns${i}`,
  sender_label: `${name}のエージェント`,
  recipient_did: SEED_AGENT.did,
  recipient_label: SEED_AGENT.label,
  thread_id: null,
  subject_encrypted: "土曜の打ち合わせについて",
  storage_ref: `byos://localfs/columns-${i}.bin`,
  status: i === 1 ? "unread" : "read",
  priority: "normal",
  ai_category: null,
  created_at: "2026-05-08T01:00:00Z",
  trust_score: 0.9,
  folder: "inbox",
  starred: false,
}));

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(context, baseURL);
  await page.route("**/api/messages?**", (route) =>
    route.fulfill({ json: { messages, total: messages.length, page: 1, per_page: 50 } }),
  );
  await page.route("**/api/contact-keys", (route) => route.fulfill({ json: { wraps: [] } }));
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
});

const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().width));

async function drag(page: Page, name: string, by: number) {
  const box = (await page.getByTestId(`col-handle-${name}`).boundingBox())!;
  const y = box.y + Math.min(box.height / 2, 280);
  await page.mouse.move(box.x + 8, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 8 + by, y, { steps: 6 });
  await page.mouse.up();
}

async function shot(page: Page, name: string) {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
}

test("the menu folds to icons, keeps its names, and stays folded", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".circle-home")).toBeVisible();
  expect(await width(page, ".x-nav")).toBe(260);
  await shot(page, "home_open");
  await page.getByTestId("nav-fold").click();
  expect(await width(page, ".x-nav")).toBe(72);
  const link = page.locator(".x-nav").getByRole("link", { name: /会話/ }).first();
  await link.hover();
  await expect(page.locator(".x-nav-tip")).toHaveText("会話");
  await shot(page, "home_folded");
  await link.click();
  await expect(page).toHaveURL(/conversations/);
  expect(await width(page, ".x-nav")).toBe(72);
  await page.reload();
  expect(await width(page, ".x-nav")).toBe(72);
  await expect(page.getByTestId("nav-fold")).toHaveAttribute("aria-expanded", "false");
  await page.getByTestId("nav-fold").click();
  expect(await width(page, ".x-nav")).toBe(260);
});

test("dragging the menu resizes it, and folds it when narrow", async ({ page }) => {
  await page.goto("/");
  await drag(page, "nav", 60);
  expect(await width(page, ".x-nav")).toBe(320);
  await page.reload();
  expect(await width(page, ".x-nav")).toBe(320);
  await drag(page, "nav", -250);
  expect(await width(page, ".x-nav")).toBe(72);
  await drag(page, "nav", 200);
  expect(await width(page, ".x-nav")).toBe(272);
  await page.getByTestId("col-handle-nav").dblclick();
  expect(await width(page, ".x-nav")).toBe(260);
});

test("home: the drawing and the list beside it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".circle-home")).toBeVisible();
  const before = await width(page, ".circle-home");
  await drag(page, "home", -120);
  const after = await width(page, ".circle-home");
  expect(Math.abs(before - 120 - after)).toBeLessThanOrEqual(3);
  await shot(page, "home_dragged");
  await page.reload();
  await expect(page.locator(".circle-home")).toBeVisible();
  expect(Math.abs((await width(page, ".circle-home")) - after)).toBeLessThanOrEqual(2);
  // However far it is dragged, the other side stays readable.
  await drag(page, "home", 900);
  expect(await width(page, ".circle-judgment")).toBeGreaterThanOrEqual(355);
  await page.getByTestId("col-handle-home").dblclick();
  expect(await width(page, ".circle-home")).toBe(before);
});

test("conversations: the drawing and the list have their own widths", async ({ page }) => {
  await page.goto("/conversations");
  await expect(page.locator(".dm-row")).toHaveCount(4);
  const map = await width(page, ".dm-list");
  await drag(page, "conversationsMap", -100);
  const dragged = await width(page, ".dm-list");
  expect(Math.abs(map - 100 - dragged)).toBeLessThanOrEqual(3);
  await shot(page, "conv_map");
  await page.getByTestId("circle-list").click();
  expect(await width(page, ".dm-list")).toBe(380);
  await drag(page, "conversations", 80);
  expect(await width(page, ".dm-list")).toBe(460);
  await page.locator(".dm-row").first().click();
  await shot(page, "conv_list");
  await page.getByTestId("col-handle-conversations").focus();
  await page.keyboard.press("ArrowLeft");
  expect(await width(page, ".dm-list")).toBe(444);
  await drag(page, "conversations", 2000);
  expect(await width(page, ".dm-pane")).toBeGreaterThanOrEqual(359);
  await page.getByTestId("circle-map").click();
  expect(Math.abs((await width(page, ".dm-list")) - dragged)).toBeLessThanOrEqual(2);
});

test("agents: the list can be dragged; phones keep the drawer", async ({ page }) => {
  await page.goto("/settings/agents");
  await expect(page.locator(".thread-list")).toBeVisible();
  expect(await width(page, ".thread-list")).toBe(340);
  await drag(page, "agents", -60);
  expect(await width(page, ".thread-list")).toBe(280);
  await page.getByTestId("nav-fold").click();
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await page.mouse.move(700, 700);
  if (process.env.SHOT_DIR) await page.waitForTimeout(600);
  await shot(page, "agents_dark");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("col-handle-agents")).toBeHidden();
  await expect(page.getByTestId("nav-fold")).toBeHidden();
  await page.locator(".x-drawer-toggle").click();
  await expect(page.locator(".x-nav").getByText("アーカイブ")).toBeInViewport();
  await page.waitForTimeout(300);
  await shot(page, "phone_drawer");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
