// A card made on the sign-in page (docs/55): nothing leaves the page before
// the World ID check, and the first agent takes it over only when asked.
import { expect, test, type Page } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { createAgent, mockOwnAgent } from "./_helpers/own-agent";

const KEY = "nexusinbox.trial-card";
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOT_DIR) return;
  // These pages scroll inside themselves, so make the window as tall as they are.
  const size = page.viewportSize()!;
  await page.setViewportSize({ ...size, height: 2000 });
  await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
  await page.setViewportSize(size);
};
const kept = (page: Page) => page.evaluate((key) => sessionStorage.getItem(key), KEY);
/** As the sign-in page leaves it on the way to World ID. */
const keep = async (page: Page, minutesAgo = 0) => {
  await page.goto("/terms");
  await page.evaluate(
    ([key, at]) => sessionStorage.setItem(key as string, JSON.stringify({ v: 1, at, label: "Luna", owner_name: "@hana", theme: "aurora" })),
    [KEY, Date.now() - minutesAgo * 60_000] as const,
  );
};

for (const lang of ["ja", "en"] as const)
  test(`from the demo's result to a card, on a phone (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.addInitScript((l) => localStorage.setItem("nexusinbox-locale", l), lang);
    const sent: string[] = [];
    page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
    await page.goto("/login");
    await page.getByTestId("contact-demo").locator("button:not([aria-pressed])").first().click();
    await expect(page.getByTestId("trial-open")).toHaveCount(0);
    await shot(page, `trial_result_${lang}`);
    await page.getByTestId("demo-make-card").click();

    const maker = page.getByTestId("trial-card");
    await expect(maker.locator("h2")).toBeFocused();
    await expect(maker.locator("h2")).toBeInViewport();
    await expect(page.getByTestId("trial-start")).toBeDisabled();
    await page.getByTestId("trial-label").fill("とても長い名前のエージェントさんですよろしくね".repeat(2));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.getByTestId("trial-label").fill("Luna");
    await page.getByTestId("trial-owner").fill("@hana_trial");
    const card = maker.getByTestId("contact-card").first();
    for (const theme of ["Aurora", "Minimal", "Cosmos"]) {
      await maker.locator(`.ic-swatch.${theme.toLowerCase()}`).click();
      await expect(card).toHaveAttribute("data-theme", theme.toLowerCase());
    }
    await expect(card).toContainText("@hana_trial");
    // Nobody has been checked yet, and the card must not say so.
    await expect(maker.getByTestId("contact-card").first()).not.toContainText("World ID");
    await shot(page, `trial_make_${lang}`);
    expect(await kept(page)).toBeNull();
    expect(sent.join("\n")).not.toContain("hana_trial");
    expect(page.url()).not.toContain("hana");

    await page.getByTestId("trial-clear").click();
    await expect(page.getByTestId("trial-label")).toHaveValue("");
    await expect(page.getByTestId("trial-owner")).toHaveValue("");
  });

for (const lang of ["ja", "en"] as const)
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [1200, 800],
  ])
    test(`the card is offered on the first screen (${lang}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((l) => localStorage.setItem("nexusinbox-locale", l), lang);
      await page.goto("/login");
      const make = page.getByTestId("hero-make-card");
      await expect(make).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await shot(page, `invite_${lang}_${width}`);
      await page.locator('a[href="#demo"]').click();
      await expect(page.getByTestId("contact-demo")).toBeInViewport({ ratio: 0.5 });
      await make.click();
      await expect(page.locator("#trial-title")).toBeFocused();
      await expect(page.locator("#trial-title")).toBeInViewport();
      await expect(page.getByTestId("trial-invite")).toHaveCount(0);
    });

test("giving up World ID keeps the card; starting without it does not", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
  // The check itself, cancelled from its own frame.
  await page.route("**/login/idkit*", (r) =>
    r.fulfill({ contentType: "text/html", body: `<script>setTimeout(() => parent.postMessage({ type: "idkit/auth-cancelled" }, location.origin), 300)</script>` }),
  );
  await page.goto("/login");
  await page.getByTestId("trial-open").click();
  await page.getByTestId("trial-label").fill("Luna");
  await page.getByTestId("trial-start").click();
  await expect(page.getByText("名刺はそのまま残っています。")).toBeVisible();
  await expect(page.getByTestId("trial-label")).toHaveValue("Luna");
  expect(await kept(page)).toContain("Luna");
  // On a phone the page is opened anew.
  await page.reload();
  await expect(page.getByTestId("trial-label")).toHaveValue("Luna");
  await expect(page.getByText("名刺はそのまま残っています。")).toBeVisible();
  // What is kept follows the card on screen, so an old name does not come back.
  await page.getByTestId("trial-owner").fill("@hana");
  await page.getByTestId("trial-label").fill("Sol");
  await page.getByTestId("trial-owner").fill("");
  await page.reload();
  await expect(page.getByTestId("trial-label")).toHaveValue("Sol");
  await expect(page.getByTestId("trial-owner")).toHaveValue("");
  await page.getByTestId("login-cta").click();
  expect(await kept(page)).toBeNull();
});

test("a cleared card stays cleared after giving up World ID", async ({ page }) => {
  await keep(page);
  await page.goto("/login");
  await expect(page.getByTestId("trial-label")).toHaveValue("Luna");
  await page.getByTestId("trial-clear").click();
  expect(await kept(page)).toBeNull();
  await page.reload();
  await expect(page.getByTestId("trial-open")).toBeVisible();
  await expect(page.getByTestId("trial-card")).toHaveCount(0);
});

test("the first agent takes the card over, and the AI's words come next", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await keep(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByTestId("first-run-step")).toContainText("ステップ 1 / 4");
  await expect(page.getByTestId("trial-label")).toHaveValue("Luna");
  await expect(page.getByTestId("contact-card")).toHaveAttribute("data-theme", "aurora");
  await shot(page, "trial_create");
  await page.getByTestId("trial-label").fill("Sol");
  await page.getByTestId("first-run-create").click();
  await expect(page.getByText("どこまで任せますか？")).toBeVisible();
  expect(state.agent).toMatchObject({ label: "Sol", owner_name: "@hana" });
  expect(state.patches).toEqual([{ owner_name: "@hana" }]);
  expect(await kept(page)).toBeNull();

  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-next").click();
  const done = page.getByTestId("first-run-done");
  await expect(done).toContainText("あなたの連絡先ができました");
  await expect(done).toContainText("まだ公開していません");
  await expect(done.getByTestId("contact-card")).toHaveAttribute("data-theme", "aurora");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await shot(page, "trial_done");
  await page.getByTestId("card-invite-go").click();
  await expect(page.getByTestId("card-ask-ai")).toBeInViewport();
  await expect(page.getByTestId("contact-card")).toHaveAttribute("data-theme", "aurora");
  expect(JSON.stringify(state.patches)).not.toContain("share_enabled");
});

test("the card can be left, or an AI connected first with it", async ({ page, context, baseURL }) => {
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await keep(page);
  await page.goto("/onboarding");
  await page.getByTestId("trial-label").fill("Sol");
  await page.getByTestId("trial-owner").fill("@sol");
  await page.locator(".ic-swatch.minimal").click();
  await page.getByTestId("first-run-connect-first").click();
  await expect(page.getByTestId("first-run-ai-claude-code")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("first-run-next").click();
  // As edited here, not as it was before signing in; also after a reload.
  for (const again of [false, true]) {
    if (again) await page.reload();
    await expect(page.getByTestId("trial-label")).toHaveValue("Sol");
    await expect(page.getByTestId("trial-owner")).toHaveValue("@sol");
    await expect(page.getByTestId("contact-card")).toHaveAttribute("data-theme", "minimal");
  }
  await page.getByTestId("first-run-card-decline").click();
  await expect(page.getByTestId("first-run-next")).toBeDisabled();
  expect(await kept(page)).toBeNull();
  await page.getByTestId("first-run-ai-web").click();
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run-name")).toHaveValue("");
  expect(state.agent).toBeNull();
});

test("a name that is not saved does not undo the address", async ({ page, context, baseURL }) => {
  await mockOwnAgent(page);
  await page.route("**/api/agents/*", (r) => (r.request().method() === "PATCH" ? r.fulfill({ status: 500, json: { code: "x", message: "x" } }) : r.fallback()));
  await seedAuthSessionCookie(context, baseURL);
  await keep(page);
  await page.goto("/onboarding");
  await page.getByTestId("first-run-create").click();
  await expect(page.getByText("名乗る名前を保存できませんでした")).toBeVisible();
  await expect(page.getByText("どこまで任せますか？")).toBeVisible();
});

for (const lang of ["ja", "en"] as const)
  test(`a design this browser would not keep is not called saved (${lang})`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await mockOwnAgent(page);
    await seedAuthSessionCookie(context, baseURL);
    await page.addInitScript((l) => {
      localStorage.setItem("nexusinbox-locale", l);
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.startsWith("nexusinbox.card-draft")) throw new DOMException("full", "QuotaExceededError");
        set.call(this, key, value);
      };
    }, lang);
    await keep(page);
    await page.goto("/onboarding");
    await page.getByTestId("first-run-create").click();
    const failed = lang === "ja" ? "名刺のデザインをこのブラウザに保存できませんでした" : "this browser could not keep the card’s design";
    await expect(page.getByText(failed)).toBeVisible();
    await page.getByTestId("first-run-next").click();
    await page.getByTestId("first-run-next").click();
    const done = page.getByTestId("first-run-done");
    await expect(done.locator("li").first()).toHaveAttribute("data-check", "warn");
    await expect(done).not.toContainText(lang === "ja" ? "下書きがあります" : "A draft is kept");
    await expect(page.getByText(failed)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await shot(page, `trial_design_failed_${lang}`);
  });

test("after 30 minutes the card is gone and the setup goes on", async ({ page, context, baseURL }) => {
  await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await keep(page, 31);
  await page.goto("/onboarding");
  await expect(page.getByText("30 分が過ぎたので消しました")).toBeVisible();
  await expect(page.getByTestId("first-run-name")).toHaveValue("");
  await expect(page.getByTestId("contact-card")).toHaveCount(0);
  await shot(page, "trial_late");
});

test("someone with an agent is told once, and nothing changes", async ({ page, context, baseURL }) => {
  const state = await mockOwnAgent(page);
  await seedAuthSessionCookie(context, baseURL);
  await createAgent(page);
  await keep(page);
  await page.goto("/");
  await expect(page.getByTestId("trial-notice")).toBeVisible();
  expect(await kept(page)).toBeNull();
  await shot(page, "trial_notice");
  await page.getByTestId("trial-notice").getByRole("button").click();
  await expect(page.getByTestId("trial-notice")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(page.getByTestId("trial-notice")).toHaveCount(0);
  expect(state.agent).toMatchObject({ label: "秘書" });
  expect(state.patches).toEqual([]);
});
