// What a person can do about unwanted messages (docs/53): block, keep them,
// ask for help. Nothing of it goes to the operator.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { didKeyFromEd25519 } from "@nexusinbox/core/device-list";
import { signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import { generateContentKey, wrapContentKeyForRecipient } from "@nexusinbox/core";
import { encryptText, serializeEncryptedPayload } from "@nexusinbox/crypto";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const THEM = "aid:ai:01E2ETHEM";
const TEXTS = [
  "はじめまして。お得なご案内があります。",
  "まだお返事をいただけていません。",
  "今すぐ返事をしないと、口座が使えなくなります。",
];
const id = (n: number) => `00000000-0000-0000-0000-0000000000f${n}`;

type Setup = { noKey?: boolean; blockFails?: boolean };

/** Three really signed and encrypted messages, opened with this browser's key. */
async function openConversation(page: Page, setup: Setup = {}) {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const them = didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const mine = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  const raw = async (key: CryptoKey, format: "raw" | "pkcs8") =>
    Buffer.from(await crypto.subtle.exportKey(format, key)).toString("base64url");
  const myPublic = await raw(mine.publicKey, "raw");
  const all = await Promise.all(
    TEXTS.map(async (text, n) => {
      const key = generateContentKey();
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
        content: { ...fields, signature_v2: { signature, sent_at: at, sender_aid: THEM, recipient_aid: SEED_AGENT.aid } },
      };
    }),
  );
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
  const blocks: string[] = [];
  let toOperator = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/reports")) toOperator += 1;
  });
  await page.route("**/api/blocks/from-message/*", (r) => {
    blocks.push(`${r.request().url().split("/").at(-1)} ${r.request().postData()}`);
    return setup.blockFails && blocks.length === 1
      ? r.fulfill({ status: 500, json: { error: "x", message: "x" } })
      : r.fulfill({ json: { id: "b1", level: "l2_identity" } });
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
  await page.getByTestId("conversation-trouble").click();
  return { blocks, reachedOperator: () => toOperator };
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/trouble-${name}.png` });
};

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(context, baseURL);
});

test("blocks the person, saves the conversation, and names who to ask", async ({ page }) => {
  const { blocks, reachedOperator } = await openConversation(page);
  const dialog = page.getByRole("dialog", { name: "困ったとき" });
  await expect(dialog.getByText("運営者はメッセージを読めないため")).toBeVisible();
  await shot(page, "open");
  const saved = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "この会話を保存" }).click();
  const text = await readFile(await (await saved).path(), "utf8");
  for (const line of TEXTS) expect(text).toContain(line);
  await expect(dialog.getByText("✓ 保存しました")).toBeVisible();
  for (const [number, href] of [["110", "tel:110"], ["#9110", "tel:%239110"], ["188", "tel:188"]]) {
    await expect(dialog.getByRole("link", { name: number, exact: true })).toHaveAttribute("href", href);
  }
  await dialog.getByRole("button", { name: "この人をブロックする" }).click();
  await expect(dialog.getByText("✓ ブロックしました")).toBeVisible();
  await shot(page, "done");
  // The whole person, by the newest message of theirs.
  expect(blocks).toEqual([`${id(2)} {"level":"l2_identity"}`]);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toHaveCount(0);
  expect(reachedOperator()).toBe(0);
});

test("says when blocking failed, and it can be tried again", async ({ page }) => {
  const { blocks } = await openConversation(page, { blockFails: true });
  const dialog = page.getByTestId("trouble-dialog");
  await dialog.getByRole("button", { name: "この人をブロックする" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ブロックできませんでした");
  await dialog.getByRole("button", { name: "この人をブロックする" }).click();
  await expect(dialog.getByText("✓ ブロックしました")).toBeVisible();
  expect(blocks).toHaveLength(2);
});

test("a browser that cannot read them can still block, not save", async ({ page }) => {
  await openConversation(page, { noKey: true });
  const dialog = page.getByTestId("trouble-dialog");
  await expect(dialog.getByText("このブラウザでは中身を開けないので、保存できません。")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "この会話を保存" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "この人をブロックする" })).toBeEnabled();
  await shot(page, "locked");
});

test("fits on a phone, in the dark theme", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox.theme", "dark"));
  await page.setViewportSize({ width: 375, height: 760 });
  await openConversation(page);
  const dialog = page.getByTestId("trouble-dialog");
  await expect(dialog.getByRole("button", { name: "閉じる" })).toBeInViewport();
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await shot(page, "phone-top");
  await dialog.getByRole("link", { name: "188" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("link", { name: "188" })).toBeInViewport();
  await shot(page, "phone-end");
});
