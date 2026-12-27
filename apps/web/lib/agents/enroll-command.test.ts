import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  agentDirName,
  cleanupCommand,
  daemonConnectCommand,
  daemonEnrollCommand,
  daemonStartCommand,
} from "./enroll-command";

describe("enroll command", () => {
  it("names the directory after the agent", () => {
    expect(agentDirName("enroll-test", "aid:ai:01M6W9J3TAQPHX7R3W591MMFYF")).toBe("enroll-test");
    expect(agentDirName("  First Secretary!  ", "aid:ai:X")).toBe("first-secretary");
    expect(agentDirName("a".repeat(40) + "-b", "aid:ai:X")).toBe("a".repeat(32));
  });

  it("falls back to the AID when the name has no usable characters", () => {
    expect(agentDirName("秘書", "aid:ai:01M6W9J3TAQPHX7R3W591MMFYF")).toBe("agent-591mmfyf");
  });

  it("puts everything in one directory and leaves the secret out", () => {
    const enroll = daemonEnrollCommand("ce027e55-c128-4f7c-b970-8f06ab4cf894", "enroll-test");
    expect(enroll).toContain("--credential-id ce027e55-c128-4f7c-b970-8f06ab4cf894");
    expect(enroll).toContain("--dir ~/.nexusinbox/enroll-test");
    expect(enroll).toContain("--api-url https://api.nexusinbox.ai");
    expect(enroll).not.toMatch(/ens_|secret/i);
    expect(daemonStartCommand("enroll-test")).toBe("nexusinbox start ~/.nexusinbox/enroll-test");
  });

  it("cleans up the folder that holds this agent, whatever it is called", () => {
    const command = cleanupCommand("aid:ai:01ABC")!;
    const home = mkdtempSync(join(tmpdir(), "nx-cleanup-"));
    const run = (text: string) =>
      spawnSync("sh", ["-c", `nexusinbox() { echo "ran $*"; }; ${text}`], { env: { ...process.env, HOME: home }, encoding: "utf8" }).stdout;
    try {
      for (const [dir, aid] of [["work", "aid:ai:01OTHER"], ["my work-2", "aid:ai:01ABC"]]) {
        mkdirSync(join(home, ".nexusinbox", dir), { recursive: true });
        writeFileSync(join(home, ".nexusinbox", dir, "agent.env"), `AGENT_INBOX_AID=${aid}\n`);
      }
      const dir = join(home, ".nexusinbox", "my work-2");
      expect(run(command)).toBe(`ran autostart off ${dir}\nran stop ${dir}\n${dir}\n`);
      expect(run(cleanupCommand("aid:ai:01NONE")!)).toBe("");
    } finally {
      rmSync(home, { recursive: true });
    }
  });

  it("makes no command from an id that is not one", () => {
    for (const aid of ["", "aid:ai:", "aid:ai:x' ; rm -rf ~ '", "aid:ai:$(id)"]) expect(cleanupCommand(aid)).toBeNull();
  });

  it("connects with just the pairing code against production", () => {
    expect(daemonConnectCommand("7KQ4P-ZX9M2")).toBe("nexusinbox connect 7KQ4P-ZX9M2");
  });
});
