#!/usr/bin/env node
// Certificate Transparency watch for the cloud-AI domain (docs/33 §14).
//
// Every certificate a public CA issues is logged. This asks Cert Spotter
// for recent issuances under agent-inbox.ai and flags any that do not
// match what we expect: Cloudflare's edge certificate for the zone, the
// Vercel redirect, the relay's own certificate, and one Let's Encrypt
// certificate per computer at <id>.mcp.agent-inbox.ai. A name a computer
// never asked for, another CA, a second certificate for the same computer
// within a month, or a burst of new ones may mean someone is issuing
// certificates for our names.
//
// Usage: node scripts/ct_watch.mjs [--days N | --last-success ISO] [--json]
//   Exits 0 and prints the findings; `--json` prints the window and one
//   issue (key, title, body) per finding, which the workflow opens.
//   `--last-success` is when the last run finished: the window then
//   reaches back past any days with no run (docs/33 §14.5). Without
//   either flag it looks back 3 days. Needs only public data.

const DOMAIN = "agent-inbox.ai";
const MCP_HOST = /^[a-km-np-z2-9]{10}\.mcp\.agent-inbox\.ai$/;
const LE = "Let's Encrypt";
// Cloudflare's Universal SSL for the zone (apex and one-level wildcard).
const CLOUDFLARE_CAS = new Set(["Sectigo", LE, "Google Trust Services", "SSL.com"]);
const REISSUE_WINDOW_DAYS = 30;
const BURST_PER_DAY = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

// How far back a run looks (docs/33 §14.5). A daily run looks back
// MIN_WINDOW_DAYS. After days with no run (GitHub Actions stopped by the
// spending limit, 2026-11-25..30), the next run reaches back to
// CATCHUP_MARGIN_DAYS before the last run that finished (Cert Spotter can
// see an issuance late), so those days are still checked. Issues open once
// per key, so checking a day twice opens nothing new.
export const MIN_WINDOW_DAYS = 3;
export const CATCHUP_MARGIN_DAYS = 2;
/** When there is no record of a last run (the lookup failed, or none yet). */
export const UNKNOWN_WINDOW_DAYS = 30;
export const MAX_WINDOW_DAYS = 90;
/** A run that finds no finished run for this long also says so. */
export const GAP_NOTICE_DAYS = 3;

const iso = (ms) => new Date(ms).toISOString();

/** Where a run starts looking (ms), given when the last run finished. */
export function windowStart(now, lastSuccess) {
  const last = lastSuccess ? Date.parse(lastSuccess) : NaN;
  if (!Number.isFinite(last)) return now - UNKNOWN_WINDOW_DAYS * DAY_MS;
  return Math.max(
    now - MAX_WINDOW_DAYS * DAY_MS,
    Math.min(now - MIN_WINDOW_DAYS * DAY_MS, last - CATCHUP_MARGIN_DAYS * DAY_MS),
  );
}

/**
 * An issue saying the watch stopped, when no run finished for
 * GAP_NOTICE_DAYS or more; null otherwise. Without it a stop goes
 * unnoticed: a run blocked by the spending limit fails with no steps.
 */
export function gapNotice(now, lastSuccess, since) {
  const last = lastSuccess ? Date.parse(lastSuccess) : NaN;
  if (!Number.isFinite(last) || now - last < GAP_NOTICE_DAYS * DAY_MS) return null;
  const key = `gap-${iso(last).slice(0, 10)}`;
  const reason = `the watch did not run for ${Math.floor((now - last) / DAY_MS)} days`;
  const body = [
    `No CT watch run finished between ${iso(last)} and ${iso(now)}.`,
    "A scheduled run that GitHub Actions does not start (for example, at the spending limit) fails with no steps; the reason is only in the job's annotation.",
    "",
    `This run looked back to ${iso(since)}, so certificates issued in the meantime were checked now. Anything unexpected among them has its own issue.`,
    "",
    "If runs keep failing, check Settings → Billing and the failed jobs' annotations (docs/33 §14.5).",
  ].join("\n");
  return { key, title: `[CT] ${reason} (${key})`, body, reason, names: [], issuer: null, not_before: null, cert_sha256: null };
}

/** The CA's short name as Cert Spotter gives it. */
export function issuerName(issuance) {
  return issuance.issuer?.friendly_name || issuance.issuer?.name || "unknown";
}

/** Why a single issuance is unexpected, or null when it is expected. */
export function unexpected(issuance) {
  const names = issuance.dns_names ?? [];
  const ca = issuerName(issuance);
  if (names.length === 0) return "no names";
  if (names.every((n) => n === DOMAIN || n === `*.${DOMAIN}`)) {
    return CLOUDFLARE_CAS.has(ca) ? null : `zone certificate from ${ca}`;
  }
  if (names.length === 1 && (names[0] === `relay.${DOMAIN}` || names[0] === `app.${DOMAIN}`)) {
    return ca === LE ? null : `${names[0]} from ${ca}`;
  }
  if (names.length === 1 && MCP_HOST.test(names[0])) {
    return ca === LE ? null : `computer certificate from ${ca}`;
  }
  return `unexpected names: ${names.join(", ")}`;
}

/** Findings for issuances that started within `days` of `now`. */
export function findings(all, now, days) {
  return findingsSince(all, now - days * DAY_MS);
}

/**
 * Findings for issuances that started at `since` (ms) or later. `all` is
 * every issuance known (older ones show reissues).
 */
export function findingsSince(all, since) {
  const recent = all.filter((c) => Date.parse(c.not_before) >= since);
  const out = [];
  for (const c of recent) {
    const reason = unexpected(c);
    if (reason) out.push({ cert: c, reason });
  }
  // A computer gets one certificate and renews it about every 60 days. A
  // second one for the same name within a month was not asked for by it.
  for (const c of recent) {
    const [name] = c.dns_names ?? [];
    if (c.dns_names?.length !== 1 || !MCP_HOST.test(name)) continue;
    const start = Date.parse(c.not_before);
    const earlier = all.find(
      (o) =>
        o !== c &&
        o.dns_names?.length === 1 &&
        o.dns_names[0] === name &&
        Date.parse(o.not_before) < start &&
        start - Date.parse(o.not_before) < REISSUE_WINDOW_DAYS * DAY_MS,
    );
    if (earlier) out.push({ cert: c, reason: `second certificate for ${name} within ${REISSUE_WINDOW_DAYS} days` });
  }
  // Many new computer certificates in one day.
  const perDay = new Map();
  for (const c of recent) {
    if (c.dns_names?.length === 1 && MCP_HOST.test(c.dns_names[0])) {
      const day = c.not_before.slice(0, 10);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
  }
  for (const [day, n] of perDay) {
    if (n > BURST_PER_DAY) {
      out.push({ cert: null, day, reason: `${n} computer certificates on ${day} (more than ${BURST_PER_DAY})` });
    }
  }
  return out;
}

/** The issue the workflow opens for a finding (one per key, ever). */
export function issueFor(f) {
  const key = f.cert ? f.cert.cert_sha256.slice(0, 16) : `burst-${f.day}`;
  const names = f.cert?.dns_names ?? [];
  const issuer = f.cert ? issuerName(f.cert) : null;
  const notBefore = f.cert?.not_before ?? null;
  const sha = f.cert?.cert_sha256 ?? null;
  const body = [
    "An unexpected certificate appeared in the Certificate Transparency logs.",
    "",
    `- Reason: ${f.reason}`,
    `- Names: ${names.join(", ")}`,
    `- Issuer: ${issuer ?? "-"}`,
    `- Valid from: ${notBefore ?? "-"}`,
    `- SHA-256: ${sha ?? "-"}`,
    "",
    `Check it on https://crt.sh/?q=${sha ?? DOMAIN}. If nobody here asked for it, follow docs/33 §14.`,
  ].join("\n");
  return { key, title: `[CT] ${f.reason} (${key})`, body, reason: f.reason, names, issuer, not_before: notBefore, cert_sha256: sha };
}

async function fetchAll() {
  const all = [];
  let after = "";
  for (let page = 0; page < 50; page++) {
    const url = new URL("https://api.certspotter.com/v1/issuances");
    url.searchParams.set("domain", DOMAIN);
    url.searchParams.set("include_subdomains", "true");
    url.searchParams.append("expand", "dns_names");
    url.searchParams.append("expand", "issuer");
    if (after) url.searchParams.set("after", after);
    const res = await fetch(url, { headers: { "User-Agent": "nexusinbox-ct-watch" } });
    if (!res.ok) throw new Error(`Cert Spotter: HTTP ${res.status}`);
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    after = batch[batch.length - 1].id;
  }
  return all;
}

async function main() {
  const args = process.argv.slice(2);
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] ?? "" : undefined);
  const now = Date.now();
  const daysArg = value("--days");
  const lastSuccess = value("--last-success");
  // --days N: a fixed window (by hand). --last-success: the workflow, which
  // may pass "" when it could not find the last run.
  const since =
    daysArg !== undefined
      ? now - Number(daysArg) * DAY_MS
      : lastSuccess !== undefined
        ? windowStart(now, lastSuccess)
        : now - MIN_WINDOW_DAYS * DAY_MS;
  const all = await fetchAll();
  const found = findingsSince(all, since);
  const gap = daysArg === undefined && lastSuccess ? gapNotice(now, lastSuccess, since) : null;
  const issues = [...(gap ? [gap] : []), ...found.map(issueFor)];
  if (args.includes("--json")) {
    console.log(JSON.stringify({ since: iso(since), last_success: lastSuccess || null, issues }));
    return;
  }
  const window = daysArg !== undefined ? `in the last ${daysArg} days` : `since ${iso(since)}`;
  console.log(`${all.length} certificates known for ${DOMAIN}; ${found.length} findings ${window}`);
  for (const issue of issues) console.log(`- ${issue.title}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
