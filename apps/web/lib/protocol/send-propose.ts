// Build, encrypt, sign and send a schedule_negotiation propose (docs/24).
// The propose page and the first-run guide's self-test both send one. The
// A2A envelope is built here rather than through @nexusinbox/core's main
// entry, which is not browser-safe.

import {
  A2A_CONTENT_TYPE,
  uuidv7,
  type A2AMessagePayload,
  type A2AProtocolBlock,
  type ScheduleProposePayload,
} from "@nexusinbox/core/a2a";
import { encryptEnvelopeText, generateContentKey } from "../crypto/envelope";
import { wrapContentKeyForRecipient, wrapContentKeyForSender } from "../crypto/keywrap";
import { deviceWraps, sendSigning, type SendPlan } from "../crypto/device-wraps";
import type { KeyWrap } from "../api/types";
import type { SendSigning } from "../api/client";

export type SendEncryptedMessage = (payload: {
  senderDid: string;
  recipientDid: string;
  subjectEncrypted: string;
  encryptedContent: string;
  encryptedKey: string;
  nonce: string;
  signing: SendSigning;
  threadId: string | null;
  contentType?: string;
  senderEncryptedKey?: string;
  encryptedKeys?: KeyWrap[];
  senderEncryptedKeys?: KeyWrap[];
}) => Promise<{ message_id: string }>;

type Outgoing = {
  senderDid: string;
  /** The sending agent (signature v2 names it, docs/40 §14.2). */
  senderAid?: string;
  signingPrivateKey: CryptoKey;
  /** Whom to wrap for, checked against the recipient's device list (planSend, docs/40 §12). */
  plan: SendPlan;
  /** The sender's own encryption key, so it can read the message later (docs/35 §5). */
  senderEncryptionKey?: string;
  subject: string;
  body: string;
  /** Called once the message is encrypted and signed, before sending. */
  onSending?: () => void;
};

export async function sendScheduleProposal(
  input: Outgoing & { payload: ScheduleProposePayload },
  send: SendEncryptedMessage,
): Promise<{ messageId: string; proposeId: string }> {
  const protocolBlock: A2AProtocolBlock = {
    id: uuidv7(),
    type: "schedule_negotiation",
    action: "propose",
    reply_to: null,
    payload: input.payload,
  };
  const a2aPayload: A2AMessagePayload = {
    v: 1,
    body: input.body,
    protocol: protocolBlock,
  };
  const messageId = await sendText({ ...input, body: JSON.stringify(a2aPayload) }, send, A2A_CONTENT_TYPE);
  return { messageId, proposeId: protocolBlock.id };
}

/** Encrypt, sign and send `body` as a new thread; an ordinary message unless `contentType` says otherwise. */
export async function sendText(input: Outgoing, send: SendEncryptedMessage, contentType?: string): Promise<string> {
  const contentKey = generateContentKey();
  const encSubject = await encryptEnvelopeText(input.subject, { contentKey });
  const encBody = await encryptEnvelopeText(input.body, { contentKey });
  const recipientDid = input.plan.recipient.did;
  const wrapped = await wrapContentKeyForRecipient(contentKey, input.plan.recipient.encryption_public_key);
  const senderEncryptedKey = await wrapContentKeyForSender(
    contentKey,
    input.plan.senderKey ?? input.senderEncryptionKey,
  );
  // Every device of both agents can read it (docs/38).
  const { encryptedKeys, senderEncryptedKeys } = await deviceWraps(contentKey, input.plan);
  input.onSending?.();
  const sent = await send({
    senderDid: input.senderDid,
    recipientDid,
    subjectEncrypted: encSubject.serialized,
    encryptedContent: encBody.serialized,
    encryptedKey: wrapped.wrappedKey,
    nonce: encBody.nonce,
    signing: sendSigning(input.signingPrivateKey, input.plan, input.senderAid),
    // New thread — the server assigns the id.
    threadId: null,
    contentType,
    senderEncryptedKey,
    encryptedKeys,
    senderEncryptedKeys,
  });
  return sent.message_id;
}
