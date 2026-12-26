/** did:key of an Ed25519 public key (base64url), as the API derives it. */
export function didFromPublicKey(publicKeyB64Url: string): string {
  const raw = Buffer.from(publicKeyB64Url, "base64url");
  const bytes = Buffer.concat([Buffer.from([0xed, 0x01]), raw]);
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = alphabet[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return `did:key:z${out}`;
}
