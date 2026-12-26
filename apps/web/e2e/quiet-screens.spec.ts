// Quieter screens (docs/49): the list says what each message is, automatic
// replies are a small status, and deleting an agent sits in the details.
import { expect, test, type Page } from "@playwright/test";
import { didKeyFromEd25519, signDeviceList } from "@nexusinbox/core/device-list";
import { signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const SECOND = {
  ...SEED_AGENT,
  id: "00000000-0000-0000-0000-000000000aa2",
  did: "did:key:zE2EAGENTSEED02",
  aid: "aid:ai:01E2ESEEDAGENT02",
  label: "Second agent",
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

async function setup(page: Page, theme: "light" | "dark", computerSeen: string) {
  await page.addInitScript((value) => {
    window.localStorage.setItem("nexusinbox-locale", "ja");
    window.localStorage.setItem("nexusinbox.theme", value);
  }, theme);
  await mockNexusInboxBackend(page);
  const agents = [{ ...SEED_AGENT, auto_reply: true }, SECOND];
  await page.route("**/api/agents", (route) => (route.request().method() === "GET" ? route.fulfill(json({ agents })) : route.fallback()));
  await page.route("**/api/agent-credentials*", (route) =>
    route.fulfill(
      json({
        credentials: [
          {
            credential_id: "c1",
            aid: SEED_AGENT.aid,
            label: "MacBook",
            status: "active",
            allowed_scopes: [],
            created_at: "2026-05-01T00:00:00Z",
            key_holder: "signer_daemon",
            last_used_at: computerSeen,
          },
        ],
      }),
    ),
  );

  // Two people whose agents sign, on a device list.
  const enc = Buffer.from(new Uint8Array(32).fill(7)).toString("base64url");
  const person = async (n: number, label: string) => {
    const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
    const did = didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
    const aid = `aid:ai:01E2EPERSON${n}`;
    const jws = await signDeviceList(pair.privateKey, {
      v: 2,
      aid,
      root: did,
      version: 1,
      issued_at: new Date(Date.now() - 86_400_000).toISOString(),
      devices: [{ did, enc, kind: "browser" }],
      signers: [did],
    });
    const resolved = {
      input: aid,
      aid,
      did,
      label,
      encryption_public_key: enc,
      key_holder: "web_keystore",
      devices: [{ did, encryption_public_key: enc }],
      device_list: { version: 1, jws },
    };
    return { pair, did, aid, label, resolved };
  };
  const people = [await person(1, "田中さんの秘書"), await person(2, "佐藤さんの秘書")];
  await page.route("**/api/recipients/resolve**", (route) => {
    const asked = decodeURIComponent(route.request().url());
    const hit = people.find((p) => asked.includes(p.aid) || asked.includes(p.did));
    return hit ? route.fulfill(json(hit.resolved)) : route.fulfill({ status: 404, body: "{}" });
  });

  const start = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const end = new Date(Date.now() + 7 * 86_400_000 + 1_800_000).toISOString();
  const protocols = [
    { id: "P1", type: "schedule_negotiation", action: "propose", reply_to: null, payload: { event_title: "打ち合わせ", candidates: [{ start, end }], required_participants: [] } },
    { id: "P2", type: "schedule_negotiation", action: "accept", reply_to: "P0", payload: { selected_candidate: { start, end } } },
  ];
  const rows = await Promise.all(
    people.map(async (p, i) => {
      const at = new Date(Date.now() - (i + 1) * 60_000).toISOString();
      const fields = {
        sender_aid: p.aid,
        sender_did: p.did,
        recipient_aid: SEED_AGENT.aid,
        recipient_did: SEED_AGENT.did,
        sent_at: at,
        content_type: "application/vnd.nexusinbox.a2a+json; v=1",
        thread_id: `22222222-2222-2222-2222-22222222222${i}`,
        subject_encrypted: "",
        encrypted_content: JSON.stringify({ v: 1, body: "", protocol: protocols[i] }),
        encrypted_key: "plain",
        nonce: "",
        sender_encrypted_key: null,
        encrypted_keys: [],
        sender_encrypted_keys: [],
        attachments: [],
      };
      const signature = await signEnvelopeV2(p.pair.privateKey, fields);
      const entry = {
        id: `00000000-0000-0000-0000-0000000000f${i}`,
        sender_did: p.did,
        sender_label: p.label,
        recipient_did: SEED_AGENT.did,
        recipient_label: SEED_AGENT.label,
        thread_id: fields.thread_id,
        subject_encrypted: "",
        status: i === 0 ? "unread" : "read",
        priority: "normal",
        ai_category: null,
        created_at: at,
        trust_score: 0.9,
        folder: "inbox",
        starred: false,
      };
      return { entry, content: { ...fields, signature_v2: { signature, sent_at: at, sender_aid: p.aid, recipient_aid: SEED_AGENT.aid } } };
    }),
  );
  await page.route("**/api/messages**", async (route) => {
    const url = new URL(route.request().url());
    const hit = rows.find((m) => url.pathname === `/api/messages/${m.entry.id}/content`);
    if (hit) return route.fulfill(json(hit.content));
    if (url.pathname === "/api/messages") {
      const list = url.searchParams.get("folder") === "inbox" ? rows.map((m) => m.entry) : [];
      return route.fulfill(json({ messages: list, total: list.length, page: 1, per_page: 100 }));
    }
    return route.fallback();
  });
}

/** This browser holds the agent's receiving key, so previews are read. */
async function holdKey(page: Page) {
  await page.evaluate(async (did) => {
    const keys = (await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair;
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("nexusinbox-keystore");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction("private-keys", "readwrite");
        tx.objectStore("private-keys").put({ id: `nexusinbox:recipient-key:${did}`, key: keys.privateKey });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, SEED_AGENT.did);
  await page.reload();
}

test("conversations: rows say what they are, auto-reply is a small status", async ({ page, context, baseURL }) => {
  await setup(page, "dark", new Date().toISOString());
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/conversations");
  await expect(page.getByTestId("dm-row").first()).toBeVisible();
  await holdKey(page);
  await page.getByTestId("circle-list").click();

  const rows = page.getByTestId("dm-row");
  await expect(rows.nth(0)).toContainText("日程調整の依頼");
  await expect(rows.nth(0)).toContainText("あなたの番");
  await expect(rows.nth(1)).toContainText("で承諾");
  await expect(page.getByText("(本文なし)")).toHaveCount(0);

  // Without a browser of its own, the agent replies from its computer.
  const status = page.getByTestId("auto-reply-status");
  await expect(status).toContainText("自動返信 オン");
  await status.click();
  const menu = page.getByTestId("auto-reply-menu");
  await expect(menu).toContainText("MacBook");
  await expect(menu).toContainText("オフ");
  await shot(page, "quiet-dark");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  const filter = page.getByTestId("conversation-filter");
  await filter.selectOption({ label: "Second agent" });
  await expect(rows).toHaveCount(0);
  await filter.selectOption("unread");
  await expect(rows).toHaveCount(1);
  await filter.selectOption("all");

  await rows.nth(1).click();
  // Verified, but the request it answers is not here: not settled.
  await expect(rows.nth(1).getByTestId("dm-row-check")).toHaveText("元の依頼が見つかりません");
  await expect(page.getByTestId("schedule-accept-card")).toContainText("日程の承諾を受信");
  await shot(page, "quiet-verified");

  await page.setViewportSize({ width: 375, height: 760 });
  await page.reload();
  await expect(rows.nth(0)).toContainText("日程調整の依頼");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, "quiet-phone-map");
  await page.getByTestId("circle-list").click();
  await status.click();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThan(400);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  await shot(page, "quiet-phone");
});

test("a stopped computer is not on; deleting an agent is in the details, the stop is not", async ({ page, context, baseURL }) => {
  await setup(page, "light", "2026-05-01T00:00:00Z");
  await seedAuthSessionCookie(context, baseURL);
  await page.goto("/conversations");
  await expect(page.getByTestId("auto-reply-status")).toContainText("停止あり");
  await page.getByText("図の見方").click();
  await expect(page.getByText("相手を押すと、くわしい内容が開きます。")).toBeVisible();
  await shot(page, "quiet-light");

  await page.goto(`/settings/agents?agent=${encodeURIComponent(SEED_AGENT.did)}`);
  await expect(page.getByRole("button", { name: "緊急停止" })).toBeVisible();
  await expect(page.getByTestId("agent-delete")).toHaveCount(0);
  await page.getByTestId("agent-details").locator("> summary").click();
  await expect(page.getByTestId("agent-delete").getByRole("button")).toBeVisible();
  await page.getByTestId("agent-delete").scrollIntoViewIfNeeded();
  // Long commands in the details do not widen the page.
  const cols = page.locator(".ap-cols");
  expect(await cols.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, "quiet-agent");
});
