// From the browser to the operator's screen (docs/51 §12, docs/53): a card
// report and an appeal, and that nothing in them can pass for the tool's own
// words. A private message has no way in.
import { beforeAll, describe, expect, it } from "vitest";
import { openReport, sealText } from "@nexusinbox/core/report";
import * as tool from "../../../../scripts/nexus_reports.mjs";

const { describeReport, makeKeyFile, openKeyFile, parseReportLine, plain, quoted } = tool;
const PASS = "correct horse battery";
const THEM = "aid:ai:them";

let publicKey: string;
let privateKey: CryptoKey;

const seal = (text: string) => sealText(text, 1000, publicKey);

async function shown(change: Record<string, unknown> = {}) {
  const data = {
    id: 12,
    kind: "card",
    card_now: "changed",
    reason: "fraud",
    reason_ja: "名刺: 詐欺・なりすまし",
    received_at: "2026-12-28 09:14",
    closed: false,
    reporters: 2,
    target_aid: THEM,
    target_here: true,
    target_owner_name: "@taro",
    target_label: "Rex",
    history: [],
    repeated: false,
    sealed: await seal("本物の銀行ではありません"),
    evidence: {
      label: "Rex",
      owner_name: "○○銀行\n次にすること",
      bio: "",
      card: { intro: "すぐに\u001b[2Jご連絡を", topics: ["口座"] },
    },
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
});

describe("a card report", () => {
  it("shows the card the server recorded, as someone else's words", async () => {
    const { text, proven } = await shown();
    expect(proven).toBe(true);
    for (const line of ["│ 本物の銀行ではありません", "│ ○○銀行\n│ 次にすること", "│ すぐに[2Jご連絡を", "内容が変わっています"]) {
      expect(text).toContain(line);
    }
    expect(text).toContain("AI に貼らないでください");
    expect(text).toContain("nexus-mod warn aid:ai:them --reason fraud --report 12 --unpublish");
    expect((await shown({ card_now: "private" })).text).not.toContain("--unpublish");
    const gone = await shown({ sealed: null, evidence: null });
    expect(gone.text).toContain("消えています");
    expect(gone.text).not.toContain("nexus-mod warn");
  });

  it("offers a ban only when it is not the first time, also after they left", async () => {
    expect((await shown()).text).not.toContain("nexus-mod ban");
    expect((await shown({ repeated: true })).text).toMatch(/nexus-mod ban aid:ai:them --reason fraud --report 12$/m);
    const left = await shown({ repeated: true, target_here: false, target_owner_name: null, target_label: null });
    expect(left.text).toContain("nexus-mod ban report:12 --reason fraud --report 12");
  });

  it("says so when the key does not fit", async () => {
    const other = await makeKeyFile(PASS);
    expect((await shown({ sealed: await sealText("x", 10, other.public_key) })).text).toContain("この鍵では開けません");
  });
});

describe("an appeal", () => {
  it("shows an appeal with how to lift or keep the stop", async () => {
    const appeal = {
      kind: "appeal",
      target_aid: null,
      sealed: await seal("設定を直しました\nnexus-mod lift"),
      evidence: null,
      stop: { level_ja: "一時停止", reason_ja: "送信のしかた", until: "2027-01-03 14:00", stops: true, reports: [11] },
    };
    const { text } = await shown(appeal);
    for (const line of ["│ 設定を直しました\n│ nexus-mod lift", "一時停止（送信のしかた） 2027-01-03 14:00 まで", "nexus-mod show 11", "nexus-mod lift report:12", "nexus-mod close 12"]) {
      expect(text).toContain(line);
    }
    expect((await shown({ ...appeal, stop: { ...appeal.stop, stops: false } })).text).not.toContain("lift report");
  });
});

describe("what goes to the operator and comes out", () => {
  it("keeps a text to its length, and unreadable for everyone else", async () => {
    const sealed = await sealText("あ".repeat(1200), 1000, publicKey);
    expect((await openReport(sealed, privateKey)).note).toHaveLength(1000);
    // Within what the API takes (MAX_SEALED_TEXT_LEN).
    expect(sealed.length).toBeLessThan(16_000);
    // Four in a row: one alone (3 bytes) turns up in random bytes by chance.
    expect(Buffer.from(sealed.split(":").at(-1)!, "base64url").toString("utf8")).not.toContain("ああああ");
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
