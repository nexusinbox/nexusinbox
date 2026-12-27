import { describe, expect, it } from "vitest";
import { translate, type Locale } from "../i18n/translate";
import { addRequest, addressRequest, checkedMcpUrl, draftReplyRequest, needsMeRequest, readTestRequest } from "./ai-requests";

const URL = "https://k3x9q7.mcp.agent-inbox.ai/mcp";
const aid = "aid:ai:01ABC";
const messageId = "0f3c1a52-8d47-4b0e-9a61-5c2e7d18b934";
const inLocale = (locale: Locale) => (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars);

describe("checkedMcpUrl", () => {
  it("takes only a plain connection URL of ours", () => {
    expect(checkedMcpUrl(URL)).toBe(URL);
    for (const bad of [
      null,
      "",
      "http://k3x9q7.mcp.agent-inbox.ai/mcp",
      "https://user:pw@k3x9q7.mcp.agent-inbox.ai/mcp",
      `${URL}?token=1`,
      `${URL}#x`,
      `${URL}; rm -rf ~`,
      `${URL}\n`,
      "https://k3x9q7.mcp.agent-inbox.ai/oauth/authorize",
      "https://mcp.agent-inbox.ai.example.com/mcp",
      "https://k3x9q7.mcpxagent-inbox.ai/mcp",
    ]) {
      expect(checkedMcpUrl(bad)).toBeNull();
    }
  });
});

describe.each(["ja", "en"] as const)("requests in %s", (locale) => {
  const t = inLocale(locale);

  it("adds for every folder, without asking for secrets", () => {
    expect(addRequest(t, URL)).toContain(`claude mcp add --scope user --transport http nexusinbox ${URL}`);
  });

  it("names the inbox and the one message", () => {
    expect(addressRequest(t, aid)).toContain(aid);
    const read = readTestRequest(t, { aid, messageId })!;
    expect(read).toContain(aid);
    expect(read).toContain(messageId);
    expect(read).toContain(t("aiRequest.common"));
    for (const text of [read, addressRequest(t, aid)!, addRequest(t, URL)]) expect(text).not.toMatch(/\{\w+\}|aiRequest\./);
  });

  it("gives nothing to copy without an id", () => {
    expect(addressRequest(t, "")).toBeNull();
    expect(readTestRequest(t, { aid, messageId: "" })).toBeNull();
    expect(readTestRequest(t, { aid: "", messageId })).toBeNull();
  });

  it("asks what needs the person, by inbox id, and saves nothing", () => {
    const text = needsMeRequest(t, aid)!;
    for (const part of [aid, "list_my_agents", "read_message", "5", t("aiRequest.common")]) expect(text).toContain(part);
    expect(text).not.toContain("create_draft");
    expect(text).not.toMatch(/\{\w+\}|aiRequest\./);
    expect(needsMeRequest(t, "Secretary")).toBeNull();
  });

  it("asks for one draft to the one message, only from a checked sender", () => {
    const text = draftReplyRequest(t, { aid, messageId })!;
    for (const part of [aid, messageId, "list_my_agents", "sender_check", "create_draft", "reply_to_message_id", t("aiRequest.common")]) expect(text).toContain(part);
    expect(text).not.toMatch(/\{\w+\}|aiRequest\./);
    expect(draftReplyRequest(t, { aid, messageId: "1" })).toBeNull();
    expect(draftReplyRequest(t, { aid: "", messageId })).toBeNull();
  });
});
