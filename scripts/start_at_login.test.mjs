// node --test scripts/start_at_login.test.mjs
// `nexusinbox start` for an agent that starts at login, with stand-ins for
// launchctl, the signer and the gateway. Nothing of this computer is touched.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const SCRIPT = new URL("./run_noninteractive_stack.sh", import.meta.url).pathname;

const LAUNCHCTL = `#!/bin/sh
S="$FAKE/job.pid"
case "$1" in
  print) [ -f "$S" ] || exit 1
    kill -0 "$(cat "$S")" 2>/dev/null && printf '\\tpid = %s\\n' "$(cat "$S")"; exit 0 ;;
  bootstrap) [ -f "$S" ] && exit 5
    "$BIN/nexusinbox" run "$AGENT" >"$FAKE/job.log" 2>&1 </dev/null & echo $! >"$S" ;;
  bootout) [ -f "$S" ] && kill "$(cat "$S")" 2>/dev/null; rm -f "$S" ;;
esac
exit 0
`;
// Opens its socket after SIGNER_DELAY seconds, or exits if told to fail.
const SIGNER = `#!/usr/bin/env node
const net = require("node:net");
const at = process.argv[process.argv.indexOf("--socket") + 1];
setTimeout(() => {
  if (process.env.SIGNER_FAILS) { console.log("wrong passphrase"); process.exit(1); }
  net.createServer().listen(at);
}, Number(process.env.SIGNER_DELAY) * 1000);
`;

function setup(env) {
  // Short: a socket path has little room.
  const fake = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "nxs-"));
  const bin = join(fake, "bin");
  const agent = join(fake, "a");
  mkdirSync(bin);
  mkdirSync(agent);
  mkdirSync(join(fake, "Library/LaunchAgents"), { recursive: true });
  const put = (name, text) => {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  };
  copyFileSync(SCRIPT, join(bin, "nexusinbox"));
  chmodSync(join(bin, "nexusinbox"), 0o755);
  put("nexusinbox-signer", SIGNER);
  put("nexusinbox-gateway", "#!/bin/sh\nexec sleep 60\n");
  put("launchctl", LAUNCHCTL);
  put("uname", "#!/bin/sh\necho Darwin\n");
  writeFileSync(join(agent, "agent.env"), `AGENT_INBOX_AID=aid:ai:TEST\nAGENT_INBOX_CREDENTIAL_ID=c1\nAGENT_INBOX_KEY_FILE=${agent}/k\n`);
  writeFileSync(join(fake, "Library/LaunchAgents/ai.nexusinbox.a.plist"), "");
  const full = { PATH: `${bin}:${process.env.PATH}`, HOME: fake, FAKE: fake, BIN: bin, AGENT: agent, SIGNER_DELAY: "0", ...env };
  const run = (...args) =>
    new Promise((done) => {
      const began = Date.now();
      execFile(join(bin, "nexusinbox"), [...args, agent], { env: full, timeout: 60_000 }, (error, stdout, stderr) =>
        done({ code: error ? (error.code ?? "killed") : 0, out: stdout + stderr, ms: Date.now() - began }),
      );
    });
  return { run, clean: async () => { await run("stop"); rmSync(fake, { recursive: true }); } };
}

test("a slow start is waited for, not called a failure", async () => {
  const { run, clean } = setup({ SIGNER_DELAY: "17" });
  try {
    const r = await run("start");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /up to a minute/);
    assert.match(r.out, /Started/);
  } finally {
    await clean();
  }
});

test("a signer that stops is a failure, said at once", async () => {
  const { run, clean } = setup({ SIGNER_FAILS: "1" });
  try {
    const r = await run("start");
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /Could not start this agent/);
    assert.ok(r.ms < 12_000, `${r.ms} ms`);
  } finally {
    await clean();
  }
});
