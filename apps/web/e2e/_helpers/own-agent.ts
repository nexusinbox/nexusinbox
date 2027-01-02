// A backend that keeps the agent made in the browser and the messages it
// sends itself: they are really encrypted, sent, received and opened.
import { expect, type Page } from "@playwright/test";
import { didFromPublicKey } from "./did";
import { mockNexusInboxBackend } from "./mocks";

/** The address the backend gives the agent. */
export const OWN_AID = "aid:ai:01E2EFIRSTHOME01";

type Row = Record<string, unknown> & { id: string; sender_did: string; recipient_did: string };
export type State = { agent: Record<string, unknown> | null; rows: Row[]; envelopes: Record<string, Record<string, unknown>>; patches: unknown[]; contentTypes: Record<string, string> };

export async function mockOwnAgent(page: Page): Promise<State> {
  const state: State = { agent: null, rows: [], envelopes: {}, patches: [], contentTypes: {} };
  const now = new Date().toISOString();
  await page.addInitScript(() => localStorage.setItem("nexusinbox-locale", "ja"));
  await mockNexusInboxBackend(page);
  await page.route("**/api/contact-keys", (r) => r.fulfill({ json: { wraps: [] } }));
  await page.route("**/api/agents*", (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ json: { agents: state.agent ? [state.agent] : [] } });
    const body = r.request().postDataJSON();
    const did = didFromPublicKey(body.public_key);
    state.agent = {
      id: "00000000-0000-0000-0000-0000000000c1",
      aid: OWN_AID,
      did,
      ...body,
      is_active: true,
      auto_reply: false,
      unread_count: 0,
      created_at: now,
      devices: [{ did, encryption_public_key: body.encryption_key, kind: "browser", activated_at: now }],
      device_list: null,
    };
    return r.fulfill({ status: 201, json: { id: state.agent!.id, did, aid: state.agent!.aid } });
  });
  await page.route("**/api/agents/*", (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    const body = r.request().postDataJSON();
    state.patches.push(body);
    state.agent = { ...state.agent, ...body };
    return r.fulfill({ json: state.agent! });
  });
  await page.route("**/api/agents/*/auto-reply-policy*", (r) => r.fulfill({ json: { policy: {}, revision: 1 } }));
  await page.route("**/api/agents/*/device-list", (r) => {
    if (r.request().method() !== "PUT") return r.fallback();
    const { jws } = r.request().postDataJSON() as { jws: string };
    const { version } = JSON.parse(Buffer.from(jws.split(".")[1], "base64url").toString("utf8")) as { version: number };
    state.agent = { ...state.agent, device_list: { version, jws } };
    return r.fulfill({ json: { version } });
  });
  await page.route("**/api/recipients/resolve*", (r) => {
    const a = state.agent!;
    return r.fulfill({
      json: {
        input: a.aid,
        aid: a.aid,
        did: a.did,
        label: a.label,
        signing_public_key: a.public_key,
        encryption_public_key: a.encryption_key,
        key_holder: "web_keystore",
        devices: [{ did: a.did, encryption_public_key: a.encryption_key }],
        device_list: a.device_list,
      },
    });
  });
  await page.route("**/api/messages**", (r) => {
    const url = new URL(r.request().url());
    if (r.request().method() === "POST") {
      const body = r.request().postDataJSON();
      const id = `00000000-0000-0000-0000-00000000000${state.rows.length + 1}`;
      state.envelopes[id] = { ...body.envelope, sender_did: body.sender_did, recipient_did: body.recipient_did };
      state.contentTypes[id] = body.envelope.metadata?.content_type;
      state.rows.unshift({
        id,
        sender_did: body.sender_did,
        sender_label: null,
        recipient_did: body.recipient_did,
        recipient_label: null,
        thread_id: null,
        subject_encrypted: body.envelope.metadata?.subject_encrypted ?? "",
        status: "unread",
        priority: "normal",
        ai_category: null,
        created_at: new Date().toISOString(),
        trust_score: 0.9,
        folder: "inbox",
        starred: false,
      });
      return r.fulfill({ status: 202, json: { message_id: id, status: "accepted" } });
    }
    const content = url.pathname.match(/\/messages\/([^/]+)\/content$/);
    if (content) return r.fulfill({ json: { ...state.envelopes[content[1]], thread_id: null, content_type: state.contentTypes[content[1]] } });
    const folder = url.searchParams.get("folder") ?? "inbox";
    const rows = folder === "inbox" || folder === "sent" ? state.rows : [];
    return r.fulfill({ json: { messages: rows, total: rows.length, page: 1, per_page: 100 } });
  });
  return state;
}

/** Make the agent through the guide, so its key is in this browser. */
export async function createAgent(page: Page) {
  await page.goto("/onboarding");
  await page.getByTestId("first-run-ai-web").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-name").fill("秘書");
  await page.getByTestId("first-run-create").click();
  await expect(page.getByText("どこまで任せますか？")).toBeVisible();
}
