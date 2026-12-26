// A message for an agent the person deleted, or from an agent that no longer
// exists: really signed, so no tampering alarm; the conversation says what is
// missing instead. Not verified either, so answering still asks.
import { expect, test } from "@playwright/test";
import { didKeyFromEd25519 } from "@nexusinbox/core/device-list";
import { signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend, SEED_AGENT } from "./_helpers/mocks";

const A2A = "application/vnd.nexusinbox.a2a+json; v=1";
const DELETED = "did:key:z6MkE2EDELETEDAGENT";
const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

test("conversation: an agent that is gone is said plainly, a changed message still alarms", async ({
  page,
  context,
  baseURL,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("nexusinbox-locale", "ja");
    window.localStorage.setItem("nexusinbox.theme", "dark");
  });
  await mockNexusInboxBackend(page);

  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const them = didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const message = async (n: number, recipientDid: string, recipientAid: string) => {
    const at = new Date(Date.now() - n * 60_000).toISOString();
    const thread = `22222222-2222-2222-2222-22222222222${n}`;
    const fields = {
      sender_aid: "aid:ai:01E2ETHEM",
      sender_did: them,
      recipient_aid: recipientAid,
      recipient_did: recipientDid,
      sent_at: at,
      content_type: A2A,
      thread_id: thread,
      subject_encrypted: "",
      encrypted_content: JSON.stringify({
        v: 1,
        body: "資料の確認をお願いします。",
        protocol: {
          id: `T${n}`,
          type: "task_delegation",
          action: "delegate",
          reply_to: null,
          payload: { task_title: "資料の確認", description: "明日までに確認してください。" },
        },
      }),
      encrypted_key: "plain",
      nonce: "",
      sender_encrypted_key: null,
      encrypted_keys: [],
      sender_encrypted_keys: [],
      attachments: [],
    };
    const signature = await signEnvelopeV2(pair.privateKey, fields);
    return {
      entry: {
        id: `00000000-0000-0000-0000-0000000000e${n}`,
        sender_did: them,
        sender_label: `相手${n}`,
        recipient_did: recipientDid,
        recipient_label: null,
        thread_id: thread,
        subject_encrypted: "",
        status: "read",
        priority: "normal",
        ai_category: null,
        created_at: at,
        trust_score: 0.9,
        folder: "inbox",
        starred: false,
      },
      content: { ...fields, signature_v2: { signature, sent_at: at, sender_aid: fields.sender_aid, recipient_aid: recipientAid } },
    };
  };
  const toDeleted = await message(1, DELETED, "aid:ai:01E2EDELETED");
  const fromGone = await message(2, SEED_AGENT.did, SEED_AGENT.aid);
  const changed = await message(3, SEED_AGENT.did, SEED_AGENT.aid);
  changed.content.encrypted_content = changed.content.encrypted_content.replace("明日", "今日");
  const all = [toDeleted, fromGone, changed];

  // The sender's agent no longer exists.
  await page.route("**/api/recipients/resolve**", (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }),
  );
  await page.route("**/api/messages**", async (route) => {
    const url = new URL(route.request().url());
    const hit = all.find((m) => url.pathname === `/api/messages/${m.entry.id}/content`);
    if (hit) return route.fulfill(json(hit.content));
    if (url.pathname === "/api/messages") {
      const list = url.searchParams.get("folder") === "sent" ? [] : all.map((m) => m.entry);
      return route.fulfill(json({ messages: list, total: list.length, page: 1, per_page: 100 }));
    }
    return route.fallback();
  });
  await seedAuthSessionCookie(context, baseURL);

  // This browser holds the receiving keys, the deleted agent's too.
  await page.goto("/conversations");
  await expect(page.getByTestId("dm-row").first()).toBeVisible();
  await page.evaluate(async (dids) => {
    const keys = (await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair;
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("nexusinbox-keystore");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction("private-keys", "readwrite");
        const store = tx.objectStore("private-keys");
        for (const did of dids) store.put({ id: `nexusinbox:recipient-key:${did}`, key: keys.privateKey });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, [DELETED, SEED_AGENT.did]);
  await page.reload();

  const rows = page.getByTestId("dm-row");
  await expect(rows).toHaveCount(2);
  // One mark each: the second conversation also holds a changed message.
  await expect(rows.nth(0).getByTestId("dm-row-gone")).toHaveText("削除したエージェントあて");
  await expect(rows.nth(0).locator(".bad")).toHaveCount(0);
  await expect(rows.nth(1).locator(".bad")).toHaveText(["送り主を確かめられません"]);
  await expect(rows.nth(1).getByTestId("dm-row-gone")).toHaveCount(0);

  await rows.nth(0).click();
  await expect(page.getByTestId("sender-gone")).toContainText("削除したエージェントあてのメッセージです");
  await expect(page.getByTestId("sender-unverified")).toHaveCount(0);
  // Said once: the request panel does not repeat it.
  await expect(page.getByTestId("request-panel")).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/gone-1.png` });

  await rows.nth(1).click();
  await expect(page.getByTestId("sender-gone")).toContainText("送り主のエージェントが見つかりません");
  page.on("dialog", (dialog) => void dialog.accept());
  // The two messages from them share a conversation; the changed one is older.
  await page.getByTestId("task-accept-btn").last().click();
  await expect(page.getByTestId("sender-unverified-confirm")).toBeVisible();

  // Only the message that was changed raises the alarm.
  await expect(page.getByTestId("sender-gone")).toHaveCount(1);
  await expect(page.getByTestId("sender-unverified")).toHaveCount(1);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/gone-3.png` });
});
