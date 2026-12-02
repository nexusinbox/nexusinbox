import { expect, test } from "@playwright/test";
import { seedAuthSessionCookie } from "./_helpers/auth";
import { mockNexusInboxBackend } from "./_helpers/mocks";
import { generateContentKey, wrapContentKeyForRecipient } from "@nexusinbox/core";
import { didKeyFromEd25519, signDeviceList } from "@nexusinbox/core/device-list";
import { encryptText, serializeEncryptedPayload } from "@nexusinbox/crypto";

test("Home explains AI permissions without enabling automation", async ({ page, baseURL }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(page.context(), baseURL);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) && request.url().includes("/api/agents/")) writes.push(request.url());
  });
  await page.goto("/");
  await page.locator("summary").filter({ hasText: "普段の AI に頼む" }).click();
  await expect(page.getByText("URL でつないだ AI は読み取りと下書き作成まで。送信はあなたがホームで確認します。", { exact: true })).toBeVisible();
  await expect(page.locator("blockquote")).toContainText("まだ送信しないで");
  await expect(page.getByRole("link", { name: "接続・復旧の手順" })).toHaveAttribute("href", "/help");
  await expect(page.getByRole("link", { name: "任せる範囲を確認" })).toBeVisible();
  // Opening instructions and delegation settings must never enable replies.
  expect(writes).toEqual([]);
  await page.screenshot({ path: "test-results/agent-experience-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 320, height: 780 });
  await expect(page.locator("blockquote")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ path: "test-results/agent-experience-mobile.png", fullPage: true, animations: "disabled" });
});

test("a draft names its recipient without an identifier, and one outside the contacts takes a second step", async ({ page, baseURL }) => {
  await page.addInitScript(() => window.localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await seedAuthSessionCookie(page.context(), baseURL);
  const keys = await crypto.subtle.generateKey("X25519", true, ["deriveBits"]) as CryptoKeyPair;
  const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url");
  const privateKey = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64");
  const contentKey = generateContentKey();
  const did = "did:key:review-test-device";
  // The recipient publishes a first device list signed by its own root, so an
  // approved send gets past the device-list check (docs/40) and reaches the network.
  const root = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]) as CryptoKeyPair;
  const recipientDid = didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", root.publicKey)));
  const recipientAid = "aid:ai:01REVIEWRECIPIENT000000000";
  const recipientEnc = Buffer.from(await crypto.subtle.exportKey("raw", (await crypto.subtle.generateKey("X25519", true, ["deriveBits"]) as CryptoKeyPair).publicKey)).toString("base64url");
  const deviceList = {
    version: 1,
    jws: await signDeviceList(root.privateKey, {
      v: 2, aid: recipientAid, root: recipientDid, version: 1, issued_at: new Date().toISOString(),
      devices: [{ did: recipientDid, enc: recipientEnc, kind: "browser" }], signers: [recipientDid],
    }),
  };
  await page.route("**/api/recipients/resolve*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("identifier") !== recipientDid) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
      return;
    }
    await route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        input: recipientDid, aid: recipientAid, did: recipientDid, label: "田中さん", encryption_public_key: recipientEnc,
        key_holder: "web_keystore", devices: [{ did: recipientDid, encryption_public_key: recipientEnc }], device_list: deviceList,
      }),
    });
  });
  const draft = {
    id: "11111111-1111-4111-8111-111111111111", aid: "aid:ai:test", sender_did: did,
    sender_label: "秘書", recipient_did: recipientDid, recipient_label: "田中さん",
    subject_encrypted: serializeEncryptedPayload(await encryptText("日程のご相談", contentKey)),
    encrypted_content: serializeEncryptedPayload(await encryptText("金曜15時はいかがですか。", contentKey)),
    signed_v2: true, in_reply_to: null, via: "Test AI", thread_id: null, content_type: "text/plain",
    sender_encrypted_keys: [{ did, key: await wrapContentKeyForRecipient(contentKey, publicKey) }],
    created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  await page.route("**/api/agent-drafts*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ drafts: [draft] }) }));
  // An empty address book that loads: the recipient is then known not to be a contact.
  await page.route("**/api/contact-keys", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ wraps: [] }) })
      : route.fallback());
  // Count the real send URL. A route glob's "*" stops at "/", so "**/api/agent-drafts*"
  // never sees /agent-drafts/{id}/send and a zero count would pass whatever happened.
  const sends: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/agent-drafts\/[^/]+\/send$/.test(new URL(request.url()).pathname)) sends.push(request.url());
  });
  await page.goto("/help");
  await page.evaluate(async ({ did, privateKey }) => {
    const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(privateKey), (c) => c.charCodeAt(0)), "X25519", false, ["deriveBits"]);
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("nexusinbox-keystore", 2);
      req.onupgradeneeded = () => {
        for (const store of ["private-keys", "wrap-keys"]) if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath: "id" });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("private-keys", "readwrite");
        tx.objectStore("private-keys").put({ id: `nexusinbox:recipient-key:${did}`, key });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, { did, privateKey });
  await page.goto("/");
  await page.getByRole("button", { name: "下書きを確認" }).click();
  await expect(page.locator(".home-bubble")).toContainText("金曜15時はいかがですか。");
  // The recipient is named right above the buttons; no technical id is shown.
  const recipient = page.getByTestId("draft-recipient");
  await expect(recipient).toContainText("田中さん");
  await expect(recipient).toContainText("未登録の相手");
  await expect(page.getByText("この相手はコンタクトにいません。", { exact: false })).toBeVisible();
  await expect(page.getByText(recipientDid)).toHaveCount(0);
  // Not a contact: the first press only asks, in place, and 「やめる」 sends nothing.
  await page.getByRole("button", { name: "この内容で送信" }).click();
  await expect(page.getByTestId("draft-confirm")).toContainText("コンタクトにいない「田中さん」に送ります。");
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByTestId("draft-confirm")).toHaveCount(0);
  await page.getByRole("button", { name: "変更を AI に頼む" }).click();
  await page.getByLabel("どこを変えますか？").fill("もう少し丁寧に");
  await expect(page.getByRole("button", { name: "元の本文と変更点を用意・コピー" })).toBeEnabled();
  expect(sends).toEqual([]);
  // The same counter sees the send once it is confirmed, so the zero above means something.
  await page.getByRole("button", { name: "この内容で送信" }).click();
  await page.getByRole("button", { name: "送信する" }).click();
  await expect.poll(() => sends.length).toBe(1);
});
