import { describe, expect, it } from "vitest";
import { isReauth, reauthLoginPath, sanitiseNextPath, uncheckedPath, withPairingHash } from "./next-path";

describe("sanitiseNextPath", () => {
  it("accepts a simple site-relative path", () => {
    expect(sanitiseNextPath("/inbox")).toBe("/inbox");
    expect(sanitiseNextPath("/settings/agents")).toBe("/settings/agents");
    expect(sanitiseNextPath("/compose?to=aid:ai:x")).toBe("/compose?to=aid:ai:x");
  });

  it("falls back to '/' on null / undefined / empty input", () => {
    expect(sanitiseNextPath(null)).toBe("/");
    expect(sanitiseNextPath(undefined)).toBe("/");
    expect(sanitiseNextPath("")).toBe("/");
  });

  it("rejects absolute URLs (open redirect primitive)", () => {
    expect(sanitiseNextPath("https://evil.example")).toBe("/");
    expect(sanitiseNextPath("http://evil.example/inbox")).toBe("/");
  });

  it("rejects protocol-relative URLs (//evil.example hops off-site)", () => {
    expect(sanitiseNextPath("//evil.example")).toBe("/");
    expect(sanitiseNextPath("//evil.example/inbox")).toBe("/");
  });

  it("rejects backslash-prefixed sneaks past naive regex", () => {
    // Some older browsers and servers normalise \\ to // before
    // navigation; reject to stay safe under every combination.
    expect(sanitiseNextPath("/\\evil.example")).toBe("/");
  });

  it("rejects scheme-only inputs without a leading slash", () => {
    expect(sanitiseNextPath("javascript:alert(1)")).toBe("/");
    expect(sanitiseNextPath("data:text/html,<script>")).toBe("/");
  });

  it("rejects paths that don't start with a slash", () => {
    expect(sanitiseNextPath("inbox")).toBe("/");
    expect(sanitiseNextPath("settings/agents")).toBe("/");
  });

  it("rejects tab / newline / control-character sneaks that the URL parser strips into //", () => {
    // `/login?next=/%09/evil.example/` decodes to "/\t/evil.example/";
    // location.assign() would drop the TAB and land on //evil.example.
    for (const sneak of [
      "/\t/evil.example/",
      "/\n/evil.example/",
      "/\r/evil.example/",
      "/\u0000/evil.example/",
      "/ /evil.example/",
    ]) {
      expect(sanitiseNextPath(sneak), JSON.stringify(sneak)).toBe("/");
    }
    // The decoded form of the query parameter, exactly as the login page reads it.
    const fromQuery = new URLSearchParams("next=/%09/evil.example/").get("next");
    expect(sanitiseNextPath(fromQuery)).toBe("/");
  });

  it("rejects dot segments that resolve back to a protocol-relative //host", () => {
    for (const raw of ["/.//evil.test", "/.//evil.test/x?y#z", "/a/..//evil.test", "/%2e//evil.test", "/././/evil.test"]) {
      expect(sanitiseNextPath(raw)).toBe("/");
    }
    // Ordinary dot segments inside the site still work.
    expect(sanitiseNextPath("/a/../settings/agents")).toBe("/settings/agents");
  });

  it("keeps the query and fragment of a same-origin path", () => {
    expect(sanitiseNextPath("/agent/did:key:z6Mk?folder=inbox#top")).toBe(
      "/agent/did:key:z6Mk?folder=inbox#top",
    );
  });
});

describe("withPairingHash (docs/40 §17.4)", () => {
  it("keeps a pairing link's part after # on the way to /pair", () => {
    expect(withPairingHash("/pair", "#ABCDE-12345.s3cr3t-Part_9")).toBe("/pair#ABCDE-12345.s3cr3t-Part_9");
  });

  it("adds nothing for other destinations or odd fragments", () => {
    expect(withPairingHash("/", "#ABCDE.x")).toBe("/");
    expect(withPairingHash("/pair", "")).toBe("/pair");
    expect(withPairingHash("/pair", "#a b")).toBe("/pair");
    expect(withPairingHash("/pair", "#a/../x")).toBe("/pair");
  });
});

describe("reauthLoginPath", () => {
  it("asks for a fresh World ID check that sign-in does not skip", () => {
    const path = reauthLoginPath("/settings/agents?addBrowser=1");
    expect(path).toBe("/login?next=%2Fsettings%2Fagents%3FaddBrowser%3D1&reauth=1");
    expect(isReauth(path.slice(path.indexOf("?")))).toBe(true);
    expect(isReauth("?next=%2F")).toBe(false);
  });

  it("goes back without checking to the same page, not marked as checked", () => {
    expect(uncheckedPath("/onboarding?agent=a1&ai=claude_code&checked=1")).toBe("/onboarding?agent=a1&ai=claude_code");
    expect(uncheckedPath("/oauth/authorize?redirect_uri=https%3A%2F%2Fx%2Fcb%3Fa%3D1#top")).toBe("/oauth/authorize?redirect_uri=https%3A%2F%2Fx%2Fcb%3Fa%3D1#top");
  });
});
