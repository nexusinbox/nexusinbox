// A conversation with someone else's agent: three really signed and
// encrypted messages of theirs.
import { expect, type Page } from "@playwright/test";
import { didKeyFromEd25519, signDeviceList } from "@nexusinbox/core/device-list";
import { signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import { generateContentKey, wrapContentKeyForRecipient } from "@nexusinbox/core";
import { encryptText, serializeEncryptedPayload } from "@nexusinbox/crypto";
import { SEED_AGENT } from "./mocks";

export const THEM = "aid:ai:01E2ETHEM";
export const TEXTS = [
  "はじめまして。お得なご案内があります。",
  "まだお返事をいただけていません。",
  "今すぐ返事をしないと、口座が使えなくなります。",
];
export const id = (n: number) => `00000000-0000-0000-0000-0000000000f${n}`;

type Setup = { noKey?: boolean; blockFails?: boolean; /** Their agent has a signed device list, so the sender checks out. */ listed?: boolean; /** This browser can write for the agent too. */ canWrite?: boolean; /** Which of the messages exist now; all of them by default. */ present?: () => number[]; /** Holds back what the nth message says until this resolves. */ hold?: Record<number, Promise<void>> };

/** Three really signed and encrypted messages, opened with this browser's key. */
export async function openConversation(page: Page, setup: Setup = {}) {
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
  const deviceList = setup.listed
    ? {
        version: 1,
        jws: await signDeviceList(pair.privateKey, {
          v: 2, aid: THEM, root: them, version: 1, issued_at: new Date().toISOString(),
          devices: [{ did: them, enc: myPublic, kind: "browser" }], signers: [them],
        }),
      }
    : null;
  await page.route("**/api/recipients/resolve**", (r) =>
    r.fulfill({
      json: {
        identifier: THEM, aid: THEM, did: them, encryption_public_key: myPublic,
        devices: deviceList ? [{ did: them, encryption_public_key: myPublic }] : [],
        ...(deviceList ? { device_list: deviceList } : {}),
      },
    }),
  );
  await page.route("**/api/messages**", async (r) => {
    const url = new URL(r.request().url());
    const hit = all.find((m) => url.pathname === `/api/messages/${m.entry.id}/content`);
    if (hit) {
      await setup.hold?.[all.indexOf(hit)];
      return r.fulfill({ json: hit.content });
    }
    if (url.pathname === "/api/messages") {
      const messages = url.searchParams.get("folder") === "sent" ? [] : all.filter((_, n) => setup.present?.().includes(n) ?? true).map((m) => m.entry);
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
      async ([did, pkcs8, canWrite]) => {
        const bytes = Uint8Array.from(atob(pkcs8), (c) => c.charCodeAt(0));
        const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "X25519" }, false, ["deriveBits"]);
        const signing = canWrite ? ((await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])) as CryptoKeyPair).privateKey : null;
        await new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("nexusinbox-keystore");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction("private-keys", "readwrite");
            tx.objectStore("private-keys").put({ id: `nexusinbox:recipient-key:${did}`, key });
            if (signing) tx.objectStore("private-keys").put({ id: `nexusinbox:signing-key:${did}`, key: signing });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          };
        });
      },
      [SEED_AGENT.did, Buffer.from(await crypto.subtle.exportKey("pkcs8", mine.privateKey)).toString("base64"), setup.canWrite ? "1" : ""],
    );
    await page.reload();
  }
  await page.getByTestId("dm-row").first().click();
  return { blocks, reachedOperator: () => toOperator };
}
