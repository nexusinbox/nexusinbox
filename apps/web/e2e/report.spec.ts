// Reporting messages to the operator (docs/51 §3): only what was chosen goes,
// sealed so that the server cannot read it, and the person is blocked.
import { expect, test, type Page } from "@playwright/test";
import { didKeyFromEd25519 } from "@nexusinbox/core/device-list";
import { signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import { generateContentKey, wrapContentKeyForRecipient } from "@nexusinbox/core";
import { openReport } from "@nexusinbox/core/report";
import { encryptText, serializeEncryptedPayload } from "@nexusinbox/crypto";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";
import { testReportPrivateKey } from "./_helpers/report-key";

const THEM = "aid:ai:01E2ETHEM";
const TEXTS = [
  "はじめまして。お得なご案内があります。",
  "まだお返事をいただけていません。",
  "今すぐ返事をしないと、口座が使えなくなります。",
];
const id = (n: number) => `00000000-0000-0000-0000-0000000000f${n}`;

type Setup = { changed?: number; status?: { remaining: number; reported_message_ids: string[] }; noKey?: boolean };

/** Three really signed and encrypted messages, opened with this browser's key. */
async function openConversation(page: Page, setup: Setup = {}) {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const them = didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const mine = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  const raw = async (key: CryptoKey, format: "raw" | "pkcs8") =>
    Buffer.from(await crypto.subtle.exportKey(format, key)).toString("base64url");
  const myPublic = await raw(mine.publicKey, "raw");
  const keys: string[] = [];
  const all = await Promise.all(
    TEXTS.map(async (text, n) => {
      const key = generateContentKey();
      keys[n] = key;
      const at = new Date(Date.now() - (TEXTS.length - n) * 3_600_000).toISOString();
      const fields = {
        sender_aid: THEM,
        sender_did: them,
        recipient_aid: SEED_AGENT.aid,
        recipient_did: SEED_AGENT.did,
        sent_at: at,
        content_type: "text/plain",
        thread_id: "22222222-2222-2222-2222-222222222222",
        subject_encrypted: serializeEncryptedPayload(await encryptText("ご連絡", key)),
        encrypted_content: serializeEncryptedPayload(await encryptText(text, key)),
        encrypted_key: await wrapContentKeyForRecipient(key, myPublic),
        nonce: "n",
        sender_encrypted_key: null,
        encrypted_keys: [],
        sender_encrypted_keys: [],
        attachments: [],
      };
      const signature = await signEnvelopeV2(pair.privateKey, fields);
      const sentAt = setup.changed === n ? new Date(Date.parse(at) + 1).toISOString() : at;
      return {
        entry: {
          id: id(n),
          sender_did: them,
          sender_label: "@taroさんのRex",
          recipient_did: SEED_AGENT.did,
          recipient_label: null,
          thread_id: fields.thread_id,
          subject_encrypted: fields.subject_encrypted,
          status: "read",
          priority: "normal",
          ai_category: null,
          created_at: at,
          trust_score: 0.9,
          folder: "inbox",
          starred: false,
        },
        content: { ...fields, signature_v2: { signature, sent_at: sentAt, sender_aid: THEM, recipient_aid: SEED_AGENT.aid } },
      };
    }),
  );
  // They took their device list down: that must not keep them from being
  // reported.
  await page.route("**/api/recipients/resolve**", (r) =>
    r.fulfill({ json: { identifier: THEM, aid: THEM, did: them, encryption_public_key: myPublic, devices: [] } }),
  );
  await page.route("**/api/messages**", async (r) => {
    const url = new URL(r.request().url());
    const hit = all.find((m) => url.pathname === `/api/messages/${m.entry.id}/content`);
    if (hit) return r.fulfill({ json: hit.content });
    if (url.pathname === "/api/messages") {
      const messages = url.searchParams.get("folder") === "sent" ? [] : all.map((m) => m.entry);
      return r.fulfill({ json: { messages, total: messages.length, page: 1, per_page: 100 } });
    }
    return r.fallback();
  });
  const sent: { reports: string[]; blocks: string[] } = { reports: [], blocks: [] };
  await page.route("**/api/reports", (r) => {
    if (r.request().method() === "GET") {
      return r.fulfill({ json: setup.status ?? { remaining: 10, reported_message_ids: [] } });
    }
    sent.reports.push(r.request().postData() ?? "");
    return r.fulfill({ status: 201 });
  });
  await page.route("**/api/blocks/from-message/*", (r) => {
    sent.blocks.push(`${r.request().url().split("/").at(-1)} ${r.request().postData()}`);
    return r.fulfill({ json: { id: "b1", level: "l2_identity" } });
  });

  await page.goto("/conversations");
  await expect(page.getByTestId("dm-row").first()).toBeVisible();
  if (!setup.noKey) {
    await page.evaluate(
      async ([did, pkcs8]) => {
        const bytes = Uint8Array.from(atob(pkcs8), (c) => c.charCodeAt(0));
        const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "X25519" }, false, ["deriveBits"]);
        await new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("nexusinbox-keystore");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction("private-keys", "readwrite");
            tx.objectStore("private-keys").put({ id: `nexusinbox:recipient-key:${did}`, key });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          };
        });
      },
      [SEED_AGENT.did, Buffer.from(await crypto.subtle.exportKey("pkcs8", mine.privateKey)).toString("base64")],
    );
    await page.reload();
  }
  await page.getByTestId("dm-row").first().click();
  await page.getByTestId("conversation-menu").click();
  await page.getByTestId("conversation-report").click();
  return { sent, keys };
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/report-${name}.png` });
};

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(context, baseURL);
});

test("hands over the chosen messages only, sealed, and blocks the person", async ({ page }) => {
  const { sent, keys } = await openConversation(page);
  const dialog = page.getByTestId("report-dialog");
  // The newest one is chosen to begin with.
  await expect(dialog.getByRole("checkbox")).toHaveCount(3);
  await expect(dialog.getByRole("checkbox").nth(2)).toBeChecked();
  await expect(dialog.getByRole("checkbox").nth(0)).not.toBeChecked();
  const next = dialog.getByRole("button", { name: "確認へ進む" });
  await expect(next).toBeDisabled();
  await expect(next).toBeInViewport();
  await shot(page, "choose");
  await dialog.getByText(TEXTS[1]).click();
  await dialog.getByRole("radio", { name: "詐欺・なりすまし" }).check();
  await dialog.getByLabel(/補足/).fill("銀行の名前を出してきました");
  await next.click();

  await expect(dialog.getByText(TEXTS[2])).toBeVisible();
  await expect(dialog.getByText(TEXTS[0])).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).toBeChecked();
  await expect(dialog.getByRole("button", { name: "通報する" })).toBeInViewport();
  await shot(page, "confirm");
  // Going back keeps what was filled in.
  await dialog.getByRole("button", { name: "戻る" }).click();
  await expect(dialog.getByLabel(/補足/)).toHaveValue("銀行の名前を出してきました");
  await next.click();
  await dialog.getByRole("button", { name: "通報する" }).click();
  await expect(dialog.getByText("通報を受け付けました")).toBeVisible();
  await expect(dialog.getByText("この人からのメッセージは、もう届きません。")).toBeVisible();
  await shot(page, "done");

  // The server gets the reason and ids, and nothing it could read.
  expect(sent.reports).toHaveLength(1);
  const body = JSON.parse(sent.reports[0]);
  expect(Object.keys(body).sort()).toEqual(["message_ids", "reason", "sealed"]);
  expect(body.reason).toBe("fraud");
  expect([...body.message_ids].sort()).toEqual([id(1), id(2)]);
  for (const secret of [...TEXTS, ...keys, "銀行"]) expect(sent.reports[0]).not.toContain(secret);
  // The operator gets those two messages with their own keys, no others.
  const contents = await openReport(body.sealed, await testReportPrivateKey());
  expect(contents.note).toBe("銀行の名前を出してきました");
  expect(contents.messages.map((m) => [m.id, m.key])).toEqual([
    [id(1), keys[1]],
    [id(2), keys[2]],
  ]);
  expect(sent.blocks).toEqual([`${id(1)} {"level":"l2_identity"}`]);
});

test("a changed or already reported message cannot be chosen", async ({ page }) => {
  const { sent } = await openConversation(page, {
    changed: 0,
    status: { remaining: 3, reported_message_ids: [id(2)] },
  });
  const boxes = page.getByTestId("report-dialog").getByRole("checkbox");
  await expect(boxes.nth(0)).toBeDisabled();
  await expect(boxes.nth(1)).toBeChecked();
  await expect(boxes.nth(2)).toBeDisabled();
  await expect(page.getByText("この人から届いたことを確かめられないので、選べません。")).toBeVisible();
  await expect(page.getByText("もう通報しています。")).toBeVisible();
  await shot(page, "problems");
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByTestId("report-dialog")).toHaveCount(0);
  expect(sent.reports).toHaveLength(0);
});

test("without the key it says what can be done", async ({ page }) => {
  await openConversation(page, { noKey: true });
  await expect(page.getByRole("heading", { name: "このブラウザからは通報できません" })).toBeVisible();
  await shot(page, "locked");
  await page.getByRole("button", { name: "相手をブロックする" }).click();
  await expect(page.getByRole("dialog", { name: "この送信者をブロック" })).toBeVisible();
});

test("past the daily limit nothing can be sent", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await openConversation(page, { status: { remaining: 0, reported_message_ids: [] } });
  await expect(page.getByRole("heading", { name: "今日はこれ以上通報できません" })).toBeVisible();
  await shot(page, "limit");
});

test("on a phone, in the dark theme, every step fits", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox.theme", "dark"));
  await page.setViewportSize({ width: 375, height: 760 });
  await openConversation(page);
  const dialog = page.getByTestId("report-dialog");
  await expect(dialog.getByRole("button", { name: "確認へ進む" })).toBeInViewport();
  await shot(page, "phone-choose");
  await dialog.getByRole("radio", { name: "迷惑メッセージ" }).check();
  await dialog.getByRole("button", { name: "確認へ進む" }).click();
  await expect(dialog.getByRole("button", { name: "通報する" })).toBeInViewport();
  await shot(page, "phone-confirm");
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await dialog.getByText("この人をブロックする").click();
  await dialog.getByRole("button", { name: "通報する" }).click();
  await expect(dialog.getByText("ブロックはしていません。")).toBeVisible();
});
