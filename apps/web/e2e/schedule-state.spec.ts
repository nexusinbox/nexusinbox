// The card, the list and "この会話の依頼" say the same about a schedule
// (docs/49): settled only when the answer matches its request.
import { expect, test, type Page } from "@playwright/test";
import { didKeyFromEd25519, signDeviceList } from "@nexusinbox/core/device-list";
import { signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

async function signer(aid: string, label: string) {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const did = didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const enc = Buffer.from(new Uint8Array(32).fill(7)).toString("base64url");
  const jws = await signDeviceList(pair.privateKey, {
    v: 2,
    aid,
    root: did,
    version: 1,
    issued_at: new Date(Date.now() - 86_400_000).toISOString(),
    devices: [{ did, enc, kind: "browser" }],
    signers: [did],
  });
  return {
    pair,
    aid,
    did,
    label,
    resolved: {
      input: aid,
      aid,
      did,
      label,
      encryption_public_key: enc,
      key_holder: "web_keystore",
      devices: [{ did, encryption_public_key: enc }],
      device_list: { version: 1, jws },
    },
  };
}
type Signer = Awaited<ReturnType<typeof signer>>;

test.use({ timezoneId: "Asia/Tokyo" });

test("a schedule is settled only when the answer matches its request", async ({ page, context, baseURL }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("nexusinbox-locale", "ja");
    window.localStorage.setItem("nexusinbox.theme", "dark");
  });
  await mockNexusInboxBackend(page);
  const me = await signer(SEED_AGENT.aid, SEED_AGENT.label);
  const settled = await signer("aid:ai:01E2ESETTLED", "田中さんの秘書");
  const missing = await signer("aid:ai:01E2EMISSING", "佐藤さんの秘書");
  const waiting = await signer("aid:ai:01E2EWAITING", "山本さんの秘書");
  await page.route("**/api/agents", (route) =>
    route.request().method() === "GET" ? route.fulfill(json({ agents: [{ ...SEED_AGENT, did: me.did }] })) : route.fallback(),
  );
  await page.route("**/api/recipients/resolve**", (route) => {
    const asked = decodeURIComponent(route.request().url());
    const hit = [me, settled, missing, waiting].find((p) => asked.includes(p.aid) || asked.includes(p.did));
    return hit ? route.fulfill(json(hit.resolved)) : route.fulfill({ status: 404, body: "{}" });
  });

  // Next Saturday or so, 22:15 in Japan.
  const day = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const slot = { start: `${day}T13:15:00Z`, end: `${day}T13:45:00Z` };
  const message = async (n: number, from: Signer, to: Signer, minutesAgo: number, protocol: object, body = "") => {
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const other = from === me ? to : from;
    const fields = {
      sender_aid: from.aid,
      sender_did: from.did,
      recipient_aid: to.aid,
      recipient_did: to.did,
      sent_at: at,
      content_type: "application/vnd.nexusinbox.a2a+json; v=1",
      thread_id: `33333333-3333-3333-3333-33333333333${[settled, missing, waiting].indexOf(other)}`,
      subject_encrypted: "",
      encrypted_content: JSON.stringify({ v: 1, body, protocol }),
      encrypted_key: "plain",
      nonce: "",
      sender_encrypted_key: null,
      encrypted_keys: [],
      sender_encrypted_keys: [],
      attachments: [],
    };
    const signature = await signEnvelopeV2(from.pair.privateKey, fields);
    return {
      entry: {
        id: `00000000-0000-0000-0000-0000000000d${n}`,
        sender_did: from.did,
        sender_label: from.label,
        recipient_did: to.did,
        recipient_label: to.label,
        thread_id: fields.thread_id,
        subject_encrypted: "",
        status: "read",
        priority: "normal",
        ai_category: null,
        created_at: at,
        trust_score: 0.9,
        folder: from === me ? "sent" : "inbox",
        starred: false,
      },
      content: { ...fields, signature_v2: { signature, sent_at: at, sender_aid: from.aid, recipient_aid: to.aid } },
    };
  };
  const propose = (id: string) => ({
    id,
    type: "schedule_negotiation",
    action: "propose",
    reply_to: null,
    payload: { event_title: "打ち合わせ", candidates: [slot], required_participants: [] },
  });
  const accept = (id: string, reply_to: string) => ({
    id,
    type: "schedule_negotiation",
    action: "accept",
    reply_to,
    payload: { selected_candidate: slot },
  });
  const rows = [
    await message(1, me, settled, 30, propose("P1")),
    // The text an earlier version sent with an acceptance.
    await message(2, settled, me, 1, accept("P2", "P1"), `${slot.start} – ${slot.end} で確定`),
    await message(3, missing, me, 2, accept("P3", "P0")),
    await message(4, me, waiting, 3, propose("P4")),
  ];
  await page.route("**/api/messages**", async (route) => {
    const url = new URL(route.request().url());
    const hit = rows.find((m) => url.pathname === `/api/messages/${m.entry.id}/content`);
    if (hit) return route.fulfill(json(hit.content));
    if (url.pathname === "/api/messages") {
      const folder = url.searchParams.get("folder");
      const list = rows.map((m) => m.entry).filter((e) => e.folder === folder);
      return route.fulfill(json({ messages: list, total: list.length, page: 1, per_page: 100 }));
    }
    return route.fallback();
  });
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/conversations");
  await page.getByTestId("circle-list").click();

  // Nothing chosen yet: two ways to start.
  const none = page.getByTestId("no-conversation");
  await expect(none.getByRole("link", { name: "新しい会話" })).toHaveAttribute("href", "/compose");
  await expect(none.getByRole("link", { name: "名刺を共有" })).toBeVisible();
  await shot(page, "state-none");

  const row = (label: string) => page.getByTestId("dm-row").filter({ hasText: label });
  const card = page.getByTestId("schedule-accept-card");
  const when = /^\S*月\d+日（.）22:15〜22:45日本時間$/;

  await row("田中さんの秘書").click();
  await expect(card).toHaveAttribute("data-standing", "agreed");
  await expect(card).toContainText("日程が確定しました");
  await expect(card).toContainText("打ち合わせ");
  await expect(card.locator("time")).toHaveText(when);
  await expect(card).not.toContainText("で確定");
  await shot(page, "state-settled");

  await expect(row("佐藤さんの秘書").getByTestId("dm-row-check")).toHaveText("元の依頼が見つかりません");
  await expect(row("佐藤さんの秘書").locator(".bad")).toHaveCount(0);
  await row("佐藤さんの秘書").click();
  await expect(card).toHaveAttribute("data-standing", "missing_original");
  await expect(card).toContainText("日程の承諾を受信");
  await expect(card).toContainText("確定とは言えません");
  await expect(card).not.toContainText("確定しました");
  await shot(page, "state-missing");

  await row("山本さんの秘書").click();
  const mine = page.getByTestId("schedule-propose-card");
  await expect(mine).toContainText("相手の回答待ち");
  // One's own request is a record: nothing to press but its times.
  await expect(mine.getByRole("button")).toHaveCount(0);
  await mine.getByText("候補 1 件を送りました").click();
  await expect(mine.locator("time")).toHaveText(when);
  await shot(page, "state-waiting");

  await page.setViewportSize({ width: 375, height: 760 });
  await page.reload();
  await page.getByTestId("circle-list").click();
  await row("佐藤さんの秘書").click();
  await expect(card).toHaveAttribute("data-standing", "missing_original");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "state-phone");
});
