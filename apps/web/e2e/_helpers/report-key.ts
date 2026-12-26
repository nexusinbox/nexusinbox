// A key pair for reports in tests, made from a seed of sevens: nothing real
// is sealed to it.
import { createPrivateKey, createPublicKey } from "node:crypto";

const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), Buffer.alloc(32, 7)]);

export const TEST_REPORT_PUBLIC_KEY = String(
  createPublicKey(createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" })).export({ format: "jwk" }).x,
);

export const testReportPrivateKey = () =>
  crypto.subtle.importKey("pkcs8", pkcs8, { name: "X25519" }, false, ["deriveBits"]);
