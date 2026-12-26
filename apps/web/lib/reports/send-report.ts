// Reporting received messages to the operator (docs/51 §3). Everything the
// operator will read is sealed here, in the reporter's browser; the server
// gets the sealed report, the reason and the message ids.

import {
  MAX_REPORT_MESSAGES,
  MAX_REPORT_NOTE,
  REPORT_REASONS,
  sealReport,
  type ReportedMessage,
  type ReportReason,
} from "@nexusinbox/core/report";
import type { DeliveredContent } from "@nexusinbox/core/envelope-v2";
import type { ReceivedCheck } from "../agents/sender-check";
import { defaultApiClient } from "../api/client";
import { unwrapContentKeyWithRecipientPrivateKey } from "../crypto/keywrap";
import { getRecipientPrivateKey } from "../crypto/recipient-keyring";
import type { ViewerKey } from "../inbox/decrypt-message";

export { MAX_REPORT_MESSAGES, MAX_REPORT_NOTE, REPORT_REASONS, type ReportReason };

/**
 * The key reports are sealed to; its private half is only on the operator's
 * computer (`scripts/nexus-mod keygen`). Without one there is nobody to
 * open a report, so reporting is not offered.
 */
export const REPORT_PUBLIC_KEY = process.env.NEXT_PUBLIC_REPORT_PUBLIC_KEY ?? "";

/**
 * Whether the sender's signature held over what was delivered, for an agent
 * that still exists. The state of the sender's device list does not matter:
 * they can take a device off it, or drop the list, to dodge a report, and
 * the server has its own record of whose key it was.
 */
export function provesSender(check: ReceivedCheck | undefined): boolean {
  return (
    check === "verified" ||
    check === "no_list" ||
    check === "not_listed" ||
    check === "root_changed" ||
    check === "broken"
  );
}

export async function sendReport(input: {
  reason: ReportReason;
  note: string;
  messages: { id: string; key: ViewerKey }[];
}): Promise<void> {
  const messages = await Promise.all(
    input.messages.map(async ({ id, key }): Promise<ReportedMessage> => {
      const [content, privateKey] = await Promise.all([
        defaultApiClient.getMessageContent(id),
        getRecipientPrivateKey(key.did),
      ]);
      if (!privateKey) throw new Error("this browser cannot open the message");
      return { id, content: content as DeliveredContent, key: await unwrapContentKeyWithRecipientPrivateKey(key.encryptedKey, privateKey) };
    }),
  );
  await defaultApiClient.createReport({
    reason: input.reason,
    sealed: await sealReport({ note: input.note, messages }, REPORT_PUBLIC_KEY),
    message_ids: input.messages.map((m) => m.id),
  });
}
