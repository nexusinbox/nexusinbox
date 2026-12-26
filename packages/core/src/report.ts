/**
 * What people write to the operator (docs/51, docs/53), browser-safe: the
 * note of a card report, and an appeal. Sealed in the browser to the
 * operator's X25519 public key and opened on the operator's own computer
 * (scripts/nexus_reports.mjs). A private message, or a key that opens one,
 * has no place in it.
 *
 * Sealing: ephemeral X25519, HKDF-SHA256 and AES-256-GCM, as a content key
 * is wrapped, under its own prefix and HKDF info so neither passes for the
 * other.
 */

export const REPORT_REASONS = ["spam", "harassment", "fraud", "illegal", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MAX_REPORT_NOTE = 300;
export const MAX_APPEAL = 1000;

const PREFIX = "rpx25519v1:";
const INFO = "nexusinbox/report-seal/v1";

type ReportContents = { v: 1; note: string };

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

/** Seal a text so that only the operator's private key opens it. */
export async function sealText(text: string, max: number, operatorPublicKey: string): Promise<string> {
  const contents: ReportContents = { v: 1, note: text.trim().slice(0, max) };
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

/** Open a sealed text with the operator's private key. Throws when it does not open. */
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
  if (contents?.v !== 1 || typeof contents.note !== "string") {
    throw new Error("unknown report format");
  }
  return contents;
}
