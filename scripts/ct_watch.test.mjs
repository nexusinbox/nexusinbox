// node --test scripts/ct_watch.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { findings, findingsSince, gapNotice, issueFor, unexpected, windowStart } from "./ct_watch.mjs";

const NOW = Date.parse("2026-11-09T06:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const cert = (names, ca, notBefore, sha = Math.random().toString(16).slice(2).padEnd(16, "0")) => ({
  dns_names: names,
  issuer: { friendly_name: ca },
  not_before: notBefore,
  cert_sha256: sha,
});

test("expected certificates pass", () => {
  assert.equal(unexpected(cert(["*.agent-inbox.ai", "agent-inbox.ai"], "Sectigo", "")), null);
  assert.equal(unexpected(cert(["*.agent-inbox.ai", "agent-inbox.ai"], "Google Trust Services", "")), null);
  assert.equal(unexpected(cert(["relay.agent-inbox.ai"], "Let's Encrypt", "")), null);
  assert.equal(unexpected(cert(["app.agent-inbox.ai"], "Let's Encrypt", "")), null);
  assert.equal(unexpected(cert(["vxf3r9rnba.mcp.agent-inbox.ai"], "Let's Encrypt", "")), null);
});

test("other names and CAs are flagged", () => {
  assert.match(unexpected(cert(["vxf3r9rnba.mcp.agent-inbox.ai"], "Sectigo", "")), /from Sectigo/);
  assert.match(unexpected(cert(["relay.agent-inbox.ai"], "Google Trust Services", "")), /from Google/);
  assert.match(unexpected(cert(["login.agent-inbox.ai"], "Let's Encrypt", "")), /unexpected names/);
  assert.match(unexpected(cert(["*.mcp.agent-inbox.ai"], "Let's Encrypt", "")), /unexpected names/);
  assert.match(unexpected(cert(["abc.mcp.agent-inbox.ai"], "Let's Encrypt", "")), /unexpected names/);
  assert.match(
    unexpected(cert(["vxf3r9rnba.mcp.agent-inbox.ai", "relay.agent-inbox.ai"], "Let's Encrypt", "")),
    /unexpected names/,
  );
  assert.match(unexpected(cert(["*.agent-inbox.ai"], "Unknown CA", "")), /zone certificate/);
});

test("only recent issuances are reported", () => {
  const all = [cert(["login.agent-inbox.ai"], "Let's Encrypt", "2026-10-01T00:00:00Z")];
  assert.equal(findings(all, NOW, 3).length, 0);
  assert.equal(findings(all, NOW, 60).length, 1);
});

test("a second certificate for one computer within 30 days is flagged", () => {
  const host = ["vxf3r9rnba.mcp.agent-inbox.ai"];
  const first = cert(host, "Let's Encrypt", "2026-10-20T00:00:00Z");
  const second = cert(host, "Let's Encrypt", "2026-11-08T00:00:00Z");
  const out = findings([first, second], NOW, 3);
  assert.equal(out.length, 1);
  assert.match(out[0].reason, /second certificate/);
  // A renewal two months later is normal.
  const old = cert(host, "Let's Encrypt", "2026-09-01T00:00:00Z");
  assert.equal(findings([old, second], NOW, 3).length, 0);
});

test("a burst of new computer certificates is flagged", () => {
  const all = Array.from({ length: 21 }, (_, i) =>
    cert([`abcdefghi${"abcdefghijkmnpqrstuvw"[i]}.mcp.agent-inbox.ai`], "Let's Encrypt", "2026-11-08T01:00:00Z"),
  );
  const out = findings(all, NOW, 3);
  const burst = out.find((f) => /21 computer certificates/.test(f.reason));
  assert.ok(burst, JSON.stringify(out.map((f) => f.reason)));
  assert.equal(issueFor(burst).key, "burst-2026-11-08");
});

test("a daily run looks back 3 days", () => {
  assert.equal(windowStart(NOW, ago(1)), NOW - 3 * DAY);
});

test("after days with no run, the window reaches back past them", () => {
  // The last run finished 7 days ago: Actions did not start the 6 since.
  assert.equal(windowStart(NOW, ago(7)), NOW - 9 * DAY);
  const missed = cert(["login.agent-inbox.ai"], "Let's Encrypt", ago(5));
  assert.equal(findings([missed], NOW, 3).length, 0, "a fixed 3-day window misses it");
  assert.equal(findingsSince([missed], windowStart(NOW, ago(7))).length, 1);
});

test("the window is capped, and wide when the last run is unknown", () => {
  assert.equal(windowStart(NOW, ago(400)), NOW - 90 * DAY);
  for (const unknown of ["", null, undefined, "not a date"]) {
    assert.equal(windowStart(NOW, unknown), NOW - 30 * DAY);
  }
});

test("a stop of 3 days or more is reported, keyed by the day of the last run", () => {
  assert.equal(gapNotice(NOW, ago(2), windowStart(NOW, ago(2))), null);
  assert.equal(gapNotice(NOW, "", windowStart(NOW, "")), null);
  const last = "2026-11-02T03:20:00Z";
  const notice = gapNotice(NOW, last, windowStart(NOW, last));
  assert.equal(notice.key, "gap-2026-11-02");
  assert.equal(notice.title, "[CT] the watch did not run for 7 days (gap-2026-11-02)");
  assert.match(notice.body, /looked back to 2026-10-31T03:20:00\.000Z/);
});

test("an unexpected certificate becomes an issue keyed by its hash", () => {
  const c = cert(["login.agent-inbox.ai"], "Let's Encrypt", ago(1), "abcdef0123456789ffff");
  const issue = issueFor(findings([c], NOW, 3)[0]);
  assert.equal(issue.key, "abcdef0123456789");
  assert.equal(issue.title, "[CT] unexpected names: login.agent-inbox.ai (abcdef0123456789)");
  assert.match(issue.body, /- Names: login\.agent-inbox\.ai/);
  assert.match(issue.body, /crt\.sh\/\?q=abcdef0123456789ffff/);
});
