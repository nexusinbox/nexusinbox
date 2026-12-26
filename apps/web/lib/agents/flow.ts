// 「いま、どう動くか」 (docs/49 stage 3): the four things the agent does, and
// what is known of each right now. Only what the settings and the last
// contact say: anything unknown is said to be so. Pure, unit tested.

import type { CloudAccessStatus, ComputerStatus } from "./agent-status";
import type { AutoReplyPreset } from "./auto-reply-presets";

export type FlowTone =
  /** Works now. */
  | "on"
  /** The person does this part. */
  | "you"
  /** Needs a look. */
  | "warn"
  /** Off, or not known yet. */
  | "off";

export type FlowPart = {
  step: "receive" | "reply" | "draft" | "send";
  tone: FlowTone;
  /** i18n key under `agentFlow.`. */
  text: string;
  vars?: Record<string, string>;
};

export function agentFlow(input: {
  /** For each source: null while loading, "failed" when it could not be read. */
  computer: ComputerStatus | null | "failed";
  /** Read together with `computer`. */
  cloud: CloudAccessStatus | null;
  preset: AutoReplyPreset | "custom" | null | "failed";
  /** Names of the AI apps let in to write drafts. */
  drafters: string[] | null | "failed";
  /** The agent has a computer, whether or not it answers. */
  hasComputer: boolean;
  /** AI tools on the computer only write drafts; undefined when the API does not say. */
  draftOnly: boolean | undefined;
}): FlowPart[] {
  const { cloud, hasComputer, draftOnly } = input;
  const known = <T>(v: T | null | "failed"): T | null => (v === "failed" ? null : v);
  const computer = known(input.computer);
  const preset = known(input.preset);
  const drafters = known(input.drafters);
  const waiting = (...from: unknown[]) => (from.includes("failed") ? "failed" : "checking");
  const stopped = computer?.kind === "silent";

  const receive: FlowPart = !computer
    ? { step: "receive", tone: "off", text: waiting(input.computer) }
    : stopped
      ? { step: "receive", tone: "warn", text: "computerStopped" }
      : { step: "receive", tone: "on", text: computer.kind === "connected" ? "onComputer" : "inBrowser" };

  const reply: FlowPart =
    !computer || preset === null
      ? { step: "reply", tone: "off", text: waiting(input.computer, input.preset) }
      : preset === "manual"
        ? { step: "reply", tone: "you", text: "replyManual" }
        : stopped
          ? { step: "reply", tone: "warn", text: "replyStopped" }
          : { step: "reply", tone: "on", text: `reply_${preset}_${computer.kind === "connected" ? "computer" : "browser"}` };

  const draft: FlowPart =
    drafters === null || !cloud
      ? { step: "draft", tone: "off", text: waiting(input.computer, input.drafters) }
      : drafters.length > 0
        ? cloud.kind === "ready"
          ? drafters.length === 1
            ? { step: "draft", tone: "on", text: "draftOne", vars: { ai: drafters[0] } }
            : { step: "draft", tone: "on", text: "draftMany", vars: { n: String(drafters.length) } }
          : { step: "draft", tone: "warn", text: "draftStopped" }
        : { step: "draft", tone: "off", text: hasComputer ? "draftLocal" : "draftNone" };

  const send: FlowPart =
    !hasComputer || draftOnly === true
      ? { step: "send", tone: "you", text: "sendYou" }
      : draftOnly === false
        ? { step: "send", tone: "warn", text: "sendDirect" }
        : { step: "send", tone: "off", text: "sendUnknown" };

  return [receive, reply, draft, send];
}
