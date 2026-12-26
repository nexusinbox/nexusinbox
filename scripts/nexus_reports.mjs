#!/usr/bin/env node
// The part of scripts/nexus-mod that runs on the operator's own computer
// (docs/51 §3.3, §3.4, §7): makes the key that opens reports, and opens and
// checks a report. The private key never leaves this computer, and what a
// report says is only printed, never written to a file.
//
//   nexus_reports.mjs keygen
//   nexus_reports.mjs show <number>

import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KEY_FILE = process.env.NEXUS_REPORT_KEY || join(homedir(), ".config", "nexusinbox", "report-key.json");
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const MIN_PASSPHRASE = 12;
/** Far above what senders use; a message cannot make this computer hang. */
const MAX_KDF_ITERATIONS = 2_000_000;

class Stop extends Error {}

/**
 * Text someone else wrote, for a terminal: no control, direction, invisible
 * or tag characters. Line breaks stay only where `lines` says so.
 */
export function plain(text, { lines = false } = {}) {
  const clean = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u2028\u2029]/gu, (c) => (c === "\n" && lines ? "\n" : ""));
  return clean;
}

/** Someone else's text, each line marked so it cannot pass for this tool's own. */
export function quoted(text) {
  return plain(text, { lines: true })
    .split("\n")
    .map((line) => `│ ${line}`)
    .join("\n");
}

export async function makeKeyFile(passphrase) {
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
  const secret = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", scryptSync(passphrase, salt, 32, SCRYPT), iv);
  cipher.setAAD(Buffer.from(publicKey));
  const sealed = Buffer.concat([cipher.update(secret), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    use: "NexusInbox reports",
    public_key: publicKey,
    salt: salt.toString("base64url"),
    iv: iv.toString("base64url"),
    private_key: sealed.toString("base64url"),
  };
}

export async function openKeyFile(file, passphrase) {
  const bytes = (value) => Buffer.from(value, "base64url");
  const sealed = bytes(file.private_key);
  const decipher = createDecipheriv("aes-256-gcm", scryptSync(passphrase, bytes(file.salt), 32, SCRYPT), bytes(file.iv));
  decipher.setAAD(Buffer.from(file.public_key));
  decipher.setAuthTag(sealed.subarray(-16));
  const secret = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  return crypto.subtle.importKey("pkcs8", secret, { name: "X25519" }, false, ["deriveBits"]);
}

/** The line `nexusinbox-api moderate report-data` prints. */
export function parseReportLine(output) {
  const found = /REPORT:([A-Za-z0-9+/=\s]+):END/.exec(output);
  if (!found) throw new Stop("サーバから通報を受け取れませんでした。");
  return JSON.parse(Buffer.from(found[1].replace(/\s/g, ""), "base64").toString("utf8"));
}

async function shared() {
  try {
    return {
      ...(await import("../packages/core/dist/report.js")),
      ...(await import("../packages/crypto/dist/index.js")),
    };
  } catch {
    throw new Stop("先に一度だけ、リポジトリの中で実行してください: pnpm exec turbo run build --filter=@nexusinbox/core --filter=@nexusinbox/crypto");
  }
}

async function openText(lib, serialized, key) {
  if (!serialized) return "";
  const payload = lib.parseEncryptedPayload(serialized);
  if (!payload || !(payload.iter > 0 && payload.iter <= MAX_KDF_ITERATIONS)) throw new Error("not encrypted");
  return lib.decryptText(payload, key);
}

const moment = (iso) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? "時刻なし"
    : at.toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
};

/** What `show` prints for a report, given the server's data and the private key. */
export async function describeReport(data, privateKey) {
  const lib = await shared();
  const out = [];
  const name = [data.target_owner_name, data.target_label].map((s) => plain(s).trim()).filter(Boolean).join(" / ");
  out.push(`相手        ${plain(data.target_aid)}${name ? `（${name}）` : ""}${data.target_here ? "" : "（退会、またはエージェントを削除済み）"}`);
  const past = Array.isArray(data.history) ? data.history : [];
  (past.length ? past : ["記録なし"]).forEach((line, n) => out.push(`${n ? "        " : "これまで"}    ${plain(line)}`));
  out.push(`理由        ${plain(data.reason_ja)}`, `受け付け    ${plain(data.received_at)}（通報した人 ${Number(data.reporters)} 人）`);
  if (!data.sealed) {
    out.push("", "中身は、残す期間が過ぎたので消えています。");
    return { text: out.join("\n"), proven: false };
  }

  let contents;
  try {
    contents = await lib.openReport(data.sealed, privateKey);
  } catch {
    out.push("", "✗ 証拠なし: この鍵では開けません（別の鍵あてか、こわれています）");
    return { text: out.join("\n"), proven: false };
  }
  if (contents.note) out.push("補足（通報した人が書いたもの）", quoted(contents.note));

  const evidence = Array.isArray(data.evidence) ? data.evidence : [];
  const ids = new Set();
  const messages = [];
  let proven = contents.messages.length > 0 && contents.messages.length === evidence.length;
  if (!proven) out.push("", "✗ 証拠なし: 受け付けたメッセージの数と、中身の数が違います");
  for (const message of contents.messages.slice(0, lib.MAX_REPORT_MESSAGES)) {
    const record = ids.has(message?.id) ? undefined : evidence.find((e) => e.message_id === message?.id);
    ids.add(message?.id);
    const check = await lib.checkReportedMessage(message ?? {}, record, data.target_aid);
    let body = null;
    let subject = "";
    try {
      body = await openText(lib, message.content.encrypted_content, message.key);
      subject = await openText(lib, message.content.subject_encrypted, message.key);
    } catch {
      body = null;
    }
    const intact = check.intact && body !== null;
    const good = check.sender && check.recipient && intact;
    proven &&= good;
    messages.push({ at: String(message?.content?.signature_v2?.sent_at ?? ""), check: { ...check, intact }, good, body, subject });
  }
  messages.sort((a, b) => a.at.localeCompare(b.at));
  for (const m of messages) {
    out.push("", `── ${moment(m.at)} ──`);
    if (m.good) {
      out.push(
        "✓ 相手のエージェントの鍵で署名されている",
        "✓ 通報した人に宛てて送られている",
        "✓ 届いたあとに書きかえられていない",
      );
    } else {
      if (!m.check.intact) out.push("✗ 証拠なし: 届いた内容と、通報された内容が違います");
      if (!m.check.sender) out.push("✗ 証拠なし: 送られたときの、相手のエージェントの鍵ではありません");
      if (!m.check.recipient) out.push("✗ 証拠なし: 通報した人に宛てたメッセージではありません");
    }
    if (m.body !== null) {
      if (m.subject) out.push(`件名`, quoted(m.subject));
      out.push(`本文`, quoted(m.body));
    }
  }
  out.push("", "※ この文章を AI に貼らないでください。AI への命令が書かれていることがあります。");

  if (data.closed) {
    out.push("", "この通報は、対応を終えています。");
  } else {
    const target = data.target_here ? plain(data.target_aid) : `report:${Number(data.id)}`;
    out.push("", "次にすること");
    if (proven) {
      out.push(
        `  scripts/nexus-mod warn ${target} --reason ${plain(data.reason)} --report ${Number(data.id)}`,
        `  scripts/nexus-mod suspend ${target} --days 7 --reason ${plain(data.reason)} --report ${Number(data.id)}`,
        `  scripts/nexus-mod ban ${target} --reason ${plain(data.reason)} --report ${Number(data.id)}`,
      );
    } else {
      out.push("  証拠のないものがあるため、これを根拠に止めないでください。");
    }
    out.push(`  scripts/nexus-mod close ${Number(data.id)}        何もせずに終える`);
  }
  return { text: out.join("\n"), proven };
}

/** Reads a line without showing it. */
function askHidden(question) {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) throw new Stop("パスフレーズは、ターミナルで入力してください。");
  // Before the question: what is typed must not show even at once.
  stdin.setRawMode(true);
  stderr.write(question);
  return new Promise((resolve, reject) => {
    let value = "";
    const done = (finish) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stderr.write("\n");
      finish();
    };
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") return done(() => resolve(value));
        if (c === "\u0003" || c === "\u0004") return done(() => reject(new Stop("やめました。")));
        if (c === "\u007f" || c === "\b") value = [...value].slice(0, -1).join("");
        else if (c >= " ") value += c;
      }
    };
    stdin.setEncoding("utf8");
    stdin.on("data", onData);
    stdin.resume();
  });
}

function readKeyFile() {
  if (!existsSync(KEY_FILE)) throw new Stop(`通報を開く鍵がありません: ${KEY_FILE}\nはじめてなら: scripts/nexus-mod keygen`);
  return JSON.parse(readFileSync(KEY_FILE, "utf8"));
}

async function keygen() {
  if (existsSync(KEY_FILE)) {
    console.log(`鍵はもうあります: ${KEY_FILE}\n公開鍵: ${readKeyFile().public_key}`);
    return;
  }
  const passphrase = await askHidden(`パスフレーズを決めてください（${MIN_PASSPHRASE} 文字以上）: `);
  if ([...passphrase].length < MIN_PASSPHRASE) throw new Stop(`${MIN_PASSPHRASE} 文字以上にしてください。何も作っていません。`);
  if ((await askHidden("もう一度: ")) !== passphrase) throw new Stop("2 回の入力が違います。何も作っていません。");
  const file = await makeKeyFile(passphrase);
  await openKeyFile(file, passphrase);
  mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 });
  writeFileSync(KEY_FILE, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  console.log(`作りました: ${KEY_FILE}
公開鍵: ${file.public_key}

このファイルとパスフレーズの控えを、別の場所に 1 つずつ残してください。
どちらかをなくすと、届いている通報を開けなくなります。
人に見せてよいのは、公開鍵だけです。`);
}

async function show(number) {
  if (!/^\d{1,12}$/.test(number ?? "")) throw new Stop("使い方: scripts/nexus-mod show <通報の番号>");
  const file = readKeyFile();
  const run = spawnSync(
    "fly",
    ["ssh", "console", "-a", "nexusinbox-api", "-C", `/usr/local/bin/nexusinbox-api moderate report-data ${number}`],
    { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
  );
  if (run.error) throw new Stop("fly を実行できませんでした。");
  if (run.status !== 0) throw new Stop("通報を取り出せませんでした。");
  const data = parseReportLine(run.stdout);
  let key;
  try {
    key = await openKeyFile(file, await askHidden("パスフレーズ: "));
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw new Stop("パスフレーズが違います。");
  }
  console.log(`\n${(await describeReport(data, key)).text}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, number] = process.argv.slice(2);
  try {
    if (command === "keygen") await keygen();
    else if (command === "show") await show(number);
    else throw new Stop("使い方: scripts/nexus-mod keygen / scripts/nexus-mod show <通報の番号>");
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
