// What the person writes to the operator (docs/51, docs/53): the note of a
// card report, and an appeal. Sealed here, in the browser. Private messages
// and their keys never go this way.

import { MAX_APPEAL, MAX_REPORT_NOTE, REPORT_REASONS, sealText, type ReportReason } from "@nexusinbox/core/report";
import { defaultApiClient } from "../api/client";

export { MAX_APPEAL, MAX_REPORT_NOTE, REPORT_REASONS, type ReportReason };

/**
 * The key reports are sealed to; its private half is only on the operator's
 * computer (`scripts/nexus-mod keygen`). Without one there is nobody to
 * open a report, so reporting is not offered.
 */
export const REPORT_PUBLIC_KEY = process.env.NEXT_PUBLIC_REPORT_PUBLIC_KEY ?? "";

/** The card itself is not sent: the operator gets the server's copy of it. */
export async function sendCardReport(input: {
  aid: string;
  reason: ReportReason;
  note: string;
  block: boolean;
}): Promise<void> {
  const { note, ...rest } = input;
  await defaultApiClient.reportCard({ ...rest, sealed: await sealText(note, MAX_REPORT_NOTE, REPORT_PUBLIC_KEY) });
}

export async function sendAppeal(input: { id: string; text: string }): Promise<void> {
  await defaultApiClient.appeal(input.id, await sealText(input.text, MAX_APPEAL, REPORT_PUBLIC_KEY));
}
