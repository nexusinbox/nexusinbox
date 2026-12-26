/**
 * Reports to the operator (docs/51 §3), browser-safe.
 *
 * The reporter's browser seals the chosen messages, with the content key
 * of each, to the operator's X25519 public key. The operator opens the
 * report on their own computer (scripts/nexus_reports.mjs) and checks it
 * against the sender's signature and what the server recorded, so a
 * reporter cannot change a word of what they received.
 *
 * Sealing: ephemeral X25519, HKDF-SHA256 and AES-256-GCM, as a content key
 * is wrapped, under its own prefix and HKDF info so neither passes for the
 * other.
 */

import { deliveredFields, verifyEnvelopeV2Signature, type DeliveredContent } from "./envelope-v2.js";

export const REPORT_REASONS = ["spam", "harassment", "fraud", "illegal", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MAX_REPORT_MESSAGES = 10;
export const MAX_REPORT_NOTE = 300;

const PREFIX = "rpx25519v1:";
const INFO = "nexusinbox/report-seal/v1";

/** A message as it was delivered, and the content key of that message only. */
export type ReportedMessage = { id: string; content: DeliveredContent; key: string };

export type ReportContents = { v: 1; note: string; messages: ReportedMessage[] };

/** What the server recorded about a reported message when it came in. */
export type ReportEvidence = {
  message_id: string;
  sender_did: string;
  recipient_aid: string;
  /** The sending key was the sender's agent's when the message was sent. */
  key_ok: boolean;
  subject_sha256: string;
};

/** The three things the operator sees; a message proves nothing unless all hold. */
export type ReportCheck = { sender: boolean; recipient: boolean; intact: boolean };

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const importPublic = (raw: Uint8Array) =>
  crypto.subtle.importKey("raw", asArrayBuffer(raw), { name: "X25519" }, false, []);

async function sealKey(privateKey: CryptoKey, publicKey: CryptoKey, salt: Uint8Array): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: "X25519", public: publicKey }, privateKey, 256);
  const hkdf = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: asArrayBuffer(salt),
      info: asArrayBuffer(new TextEncoder().encode(INFO)),
    },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Only the fields the signature covers, and nothing else the server sent along. */
function handedOver(content: DeliveredContent): DeliveredContent {
  const sig = content.signature_v2;
  if (!sig) throw new Error("a message without a signature cannot be reported");
  const f = deliveredFields(content, sig);
  return {
    sender_did: f.sender_did,
    recipient_did: f.recipient_did,
    subject_encrypted: f.subject_encrypted,
    encrypted_content: f.encrypted_content,
    encrypted_key: f.encrypted_key,
    nonce: f.nonce,
    content_type: f.content_type,
    thread_id: f.thread_id,
    sender_encrypted_key: f.sender_encrypted_key,
    encrypted_keys: f.encrypted_keys,
    sender_encrypted_keys: f.sender_encrypted_keys,
    attachments: f.attachments,
    signature_v2: {
      signature: sig.signature,
      sent_at: sig.sent_at,
      sender_aid: sig.sender_aid,
      recipient_aid: sig.recipient_aid,
    },
  };
}

/** Seal a report so that only the operator's private key opens it. */
export async function sealReport(
  input: { note: string; messages: ReportedMessage[] },
  operatorPublicKey: string,
): Promise<string> {
  const contents: ReportContents = {
    v: 1,
    note: input.note.trim().slice(0, MAX_REPORT_NOTE),
    messages: input.messages.map((m) => ({ id: m.id, key: m.key, content: handedOver(m.content) })),
  };
  const publicKey = await importPublic(fromBase64Url(operatorPublicKey));
  const ephemeral = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await sealKey(ephemeral.privateKey, publicKey, salt);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asArrayBuffer(iv) },
    key,
    asArrayBuffer(new TextEncoder().encode(JSON.stringify(contents))),
  );
  const ephemeralRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  return PREFIX + [ephemeralRaw, salt, iv, new Uint8Array(sealed)].map(toBase64Url).join(":");
}

/** Open a report with the operator's private key. Throws when it does not open. */
export async function openReport(sealed: string, operatorPrivateKey: CryptoKey): Promise<ReportContents> {
  const parts = sealed.startsWith(PREFIX) ? sealed.slice(PREFIX.length).split(":") : [];
  if (parts.length !== 4) throw new Error("not a sealed report");
  const [ephemeral, salt, iv, ciphertext] = parts.map(fromBase64Url);
  const key = await sealKey(operatorPrivateKey, await importPublic(ephemeral), salt);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asArrayBuffer(iv) },
    key,
    asArrayBuffer(ciphertext),
  );
  const contents = JSON.parse(new TextDecoder().decode(plain)) as ReportContents;
  if (contents?.v !== 1 || typeof contents.note !== "string" || !Array.isArray(contents.messages)) {
    throw new Error("unknown report format");
  }
  return contents;
}

/**
 * Whether a reported message is what `targetAid` sent to the reporter
 * (docs/51 §3.4). The report itself is not trusted: who sent it and to whom
 * come from the server's record, the text from the sender's signature. The
 * caller still has to open the body and subject with the handed-over key.
 */
export async function checkReportedMessage(
  message: ReportedMessage,
  evidence: ReportEvidence | undefined,
  targetAid: string,
): Promise<ReportCheck> {
  const none = { sender: false, recipient: false, intact: false };
  const sig = message.content?.signature_v2;
  if (!evidence || !sig) return none;
  try {
    const subject = new TextEncoder().encode(message.content.subject_encrypted);
    const subjectHash = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", asArrayBuffer(subject))));
    const signed = await verifyEnvelopeV2Signature(deliveredFields(message.content, sig), sig.signature);
    return {
      sender:
        evidence.key_ok === true &&
        message.content.sender_did === evidence.sender_did &&
        sig.sender_aid === targetAid,
      recipient: sig.recipient_aid === evidence.recipient_aid,
      intact: signed && subjectHash === evidence.subject_sha256,
    };
  } catch {
    return none;
  }
}
