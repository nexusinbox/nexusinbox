import { describe, expect, it } from "vitest";
import { agentFlow } from "./flow";

const base: Parameters<typeof agentFlow>[0] = {
  computer: { kind: "connected", device: "Mac", lastSeenAt: 1 },
  cloud: { kind: "ready", credentialId: "c", url: "u" },
  preset: "contacts",
  drafters: ["Claude"],
  hasComputer: true,
  draftOnly: true,
};
const flow = (over: Partial<typeof base> = {}) => agentFlow({ ...base, ...over }).map((p) => `${p.tone}:${p.text}`);

describe("agentFlow", () => {
  it("shows what runs, and that the person sends", () => {
    expect(flow()).toEqual(["on:onComputer", "on:reply_contacts_computer", "on:draftOne", "you:sendYou"]);
  });

  it("does not call anything running while the computer is silent", () => {
    expect(flow({ computer: { kind: "silent", device: "Mac", lastSeenAt: null }, cloud: { kind: "stopped", credentialId: "c" } })).toEqual([
      "warn:computerStopped",
      "warn:replyStopped",
      "warn:draftStopped",
      "you:sendYou",
    ]);
  });

  it("says when AI tools can send without asking", () => {
    expect(flow({ draftOnly: false })[3]).toBe("warn:sendDirect");
    expect(flow({ draftOnly: undefined })[3]).toBe("off:sendUnknown");
    // Only in the browser: there is no such tool.
    expect(flow({ draftOnly: false, hasComputer: false })[3]).toBe("you:sendYou");
  });

  it("in a browser, replies only while it is open", () => {
    const browser = { computer: { kind: "browser" } as const, cloud: { kind: "unavailable" } as const, drafters: [], hasComputer: false };
    expect(flow(browser)).toEqual(["on:inBrowser", "on:reply_contacts_browser", "off:draftNone", "you:sendYou"]);
    expect(flow({ ...browser, preset: "manual" })[1]).toBe("you:replyManual");
  });

  it("says so when something could not be read", () => {
    expect(flow({ drafters: "failed" })[2]).toBe("off:failed");
    expect(flow({ computer: "failed", cloud: null }).slice(0, 3)).toEqual(["off:failed", "off:failed", "off:failed"]);
  });

  it("claims nothing while loading", () => {
    expect(flow({ computer: null, cloud: null, preset: null, drafters: null }).slice(0, 3)).toEqual(["off:checking", "off:checking", "off:checking"]);
  });
});
