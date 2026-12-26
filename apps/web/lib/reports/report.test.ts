// A report from the reporter's browser to the operator's screen (docs/51
// §3.4, §12): what the operator's tool says about a real one, and about one
// somebody changed.
import { beforeAll, describe, expect, it } from "vitest";
import { signEnvelopeV2, type DeliveredContent } from "@nexusinbox/core/envelope-v2";
import { didKeyFromEd25519 } from "@nexusinbox/core/device-list";
import { openReport, sealReport, type ReportedMessage } from "@nexusinbox/core/report";
import { encryptEnvelopeText, generateContentKey } from "../crypto/envelope";
import { provesSender } from "./send-report";
import * as tool from "../../../../scripts/nexus_reports.mjs";

const { describeReport, makeKeyFile, openKeyFile, parseReportLine, plain, quoted } = tool;
const PASS = "correct horse battery";
const THEM = "aid:ai:them";
const ME = "aid:ai:me";

let publicKey: string;
let privateKey: CryptoKey;
let message: ReportedMessage;
let signer: CryptoKeyPair;

const sha256 = async (text: string) =>
  Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("base64url");

async function signedMessage(pair: CryptoKeyPair, text: string, id = "m1"): Promise<ReportedMessage> {
  const key = generateContentKey();
  const body = await encryptEnvelopeText(text, { contentKey: key });
  const subject = await encryptEnvelopeText("至急のご連絡", { contentKey: key });
  const fields = {
    sender_aid: THEM,
    sender_did: didKeyFromEd25519(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    recipient_aid: ME,
    recipient_did: "did:key:me",
    sent_at: "2026-12-27T23:55:00.000Z",
    content_type: "text/plain",
    thread_id: null,
    subject_encrypted: subject.serialized,
    encrypted_content: body.serialized,
    encrypted_key: "x25519v1:wrapped",
    nonce: body.nonce,
    sender_encrypted_key: null,
    encrypted_keys: [],
    sender_encrypted_keys: [],
    attachments: [],
  };
  const signature = await signEnvelopeV2(pair.privateKey, fields);
  const content: DeliveredContent = {
    ...fields,
    signature_v2: { signature, sent_at: fields.sent_at, sender_aid: THEM, recipient_aid: ME },
  };
  return { id, key, content };
}

const evidenceFor = async (m: ReportedMessage) => ({
  message_id: m.id,
  sender_did: m.content.sender_did,
  recipient_aid: ME,
  key_ok: true,
  subject_sha256: await sha256(m.content.subject_encrypted),
});

async function shown(messages: ReportedMessage[], change: Record<string, unknown> = {}) {
  const data = {
    id: 12,
    reason: "fraud",
    reason_ja: "詐欺・なりすまし",
    received_at: "2026-12-28 09:14",
    closed: false,
    reporters: 2,
    target_aid: THEM,
    target_here: true,
    target_owner_name: "@taro",
    target_label: "Rex",
    history: [],
    sealed: await sealReport({ note: "銀行の名前を出してきました", messages }, publicKey),
    evidence: [await evidenceFor(message)],
    ...change,
  };
  return describeReport(data, privateKey) as Promise<{ text: string; proven: boolean }>;
}

beforeAll(async () => {
  const file = await makeKeyFile(PASS);
  publicKey = file.public_key;
  expect(JSON.stringify(file)).not.toContain(PASS);
  await expect(openKeyFile(file, "wrong passphrase")).rejects.toThrow();
  privateKey = await openKeyFile(file, PASS);
  signer = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  message = await signedMessage(signer, "今すぐ返事をしないと、口座が使えなくなります。");
});

describe("a report", () => {
  it("holds no text or key that anyone but the operator can read", async () => {
    const sealed = await sealReport({ note: "メモ", messages: [message] }, publicKey);
    const raw = sealed.split(":").map((part) => Buffer.from(part, "base64url").toString("utf8")).join("\n") + sealed;
    for (const secret of ["口座", "メモ", message.key, message.content.sender_did, THEM]) expect(raw).not.toContain(secret);
    const other = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
    await expect(openReport(sealed, other.privateKey)).rejects.toThrow();
  });

  it("takes along only what the signature covers", async () => {
    const extra = { ...message, content: { ...message.content, sender_device_list: { version: 1, jws: "x" }, stray: 1 } };
    const contents = await openReport(await sealReport({ note: "", messages: [extra] }, publicKey), privateKey);
    const content = contents.messages[0].content;
    expect(content).toMatchObject({ encrypted_content: message.content.encrypted_content, signature_v2: message.content.signature_v2 });
    expect(Object.keys(content)).not.toContain("sender_device_list");
    expect(Object.keys(content)).not.toContain("stray");
  });

  it("is shown with the text and the next commands when everything holds", async () => {
    const { text, proven } = await shown([message]);
    expect(proven).toBe(true);
    expect(text).toContain("│ 今すぐ返事をしないと、口座が使えなくなります。");
    expect(text).toContain("│ 至急のご連絡");
    expect(text).toContain("│ 銀行の名前を出してきました");
    expect(text).toContain("nexus-mod ban aid:ai:them --reason fraud --report 12");
    expect(text).toContain("AI に貼らないでください");
    expect(text).not.toContain("✗");
  });

  it("can still lead to a ban when the person has left", async () => {
    const { text } = await shown([message], { target_here: false, target_owner_name: null, target_label: null });
    expect(text).toContain("nexus-mod ban report:12 --reason fraud --report 12");
  });

  it("proves nothing once anything was changed", async () => {
    const fake = await signedMessage(signer, "書きかえた文章");
    const c = message.content;
    const sig = c.signature_v2!;
    const evidence = await evidenceFor(message);
    const stranger = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
    const forged = await signedMessage(stranger, "なりすました文章");
    const cases: Array<[string, ReportedMessage[], Record<string, unknown>?]> = [
      ["body", [{ ...message, key: fake.key, content: { ...c, encrypted_content: fake.content.encrypted_content } }]],
      ["subject", [{ ...message, content: { ...c, subject_encrypted: fake.content.subject_encrypted } }]],
      ["time", [{ ...message, content: { ...c, signature_v2: { ...sig, sent_at: "2026-12-26T23:55:00.000Z" } } }]],
      ["recipient", [{ ...message, content: { ...c, signature_v2: { ...sig, recipient_aid: "aid:ai:other" } } }]],
      ["key", [{ ...message, key: generateContentKey() }]],
      ["another signer", [forged]],
      ["another signer, its own record", [forged], { evidence: [evidence] }],
      ["sent to someone else", [message], { evidence: [{ ...evidence, recipient_aid: "aid:ai:other" }] }],
      ["not the target's key then", [message], { evidence: [{ ...evidence, key_ok: false }] }],
      ["another agent's", [message], { target_aid: "aid:ai:innocent" }],
      ["another message of theirs", [{ ...fake, id: "m1" }]],
      ["one not received", [message, { ...fake, id: "m2" }]],
      ["the same one twice", [message, message], { evidence: [evidence, { ...evidence, message_id: "m2" }] }],
      ["nothing in it", []],
    ];
    for (const [name, messages, change] of cases) {
      const { text, proven } = await shown(messages, change);
      expect(proven, name).toBe(false);
      expect(text, name).toContain("✗ 証拠なし");
      expect(text, name).not.toContain("nexus-mod ban");
    }
  });

  it("says so when the key does not fit or the contents are gone", async () => {
    const other = await makeKeyFile(PASS);
    const { text } = await shown([message], { sealed: await sealReport({ note: "", messages: [message] }, other.public_key) });
    expect(text).toContain("この鍵では開けません");
    expect((await shown([message], { sealed: null, evidence: null })).text).toContain("消えています");
  });

  it("cannot take over the operator's terminal", () => {
    const nasty = "a\u001b[2Jb\u0007\u009bc\u202ed\u200be\u{e0041}\r\n確認 ✓\tx";
    expect(plain(nasty)).toBe("a[2Jbcde確認 ✓ x");
    expect(quoted(nasty)).toBe("│ a[2Jbcde\n│ 確認 ✓ x");
  });

  it("reads the server's line from among a shell's output", () => {
    const line = Buffer.from(JSON.stringify({ id: 12, name: "名前" })).toString("base64");
    expect(parseReportLine(`Connecting to…\r\nREPORT:${line}:END\r\n`)).toEqual({ id: 12, name: "名前" });
    expect(() => parseReportLine("nothing")).toThrow();
  });
});

describe("which messages can be reported", () => {
  it("does not let a sender out by changing their device list", () => {
    for (const ok of ["verified", "no_list", "not_listed", "root_changed", "broken"] as const) {
      expect(provesSender(ok), ok).toBe(true);
    }
    for (const no of ["altered", "missing_signature", "downgraded", "sender_gone", "former_agent", "unchecked", undefined] as const) {
      expect(provesSender(no), String(no)).toBe(false);
    }
  });
});
