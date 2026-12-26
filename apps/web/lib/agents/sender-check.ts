// Who sent a received message (docs/40 §14.5). The sender signs the whole
// envelope (signature v2); this browser checks the signature, then that
// the signing device is on the sender's device list signed by the root it
// remembers (the same pins senders use, §12.4). The rules are core
// `checkSender`; the gateway makes the same decisions.

import {
  checkSender,
  pinAfterCheck,
  type DeliveredContent,
  type SenderCheckState,
} from "@nexusinbox/core/envelope-v2";
import type { DevicePin } from "@nexusinbox/core/device-list";
import { ApiError, defaultApiClient, deviceListHistory } from "../api/client";
import type { Agent, MessageContentResponse, RecipientResolutionResponse } from "../api/types";
import { loadAddressBook } from "../contacts/address-book";
import { hasRecipientPrivateKey } from "../crypto/recipient-keyring";
import {
  contactForAid,
  contactsOpened,
  knownAidFor,
  knownSigner,
  loadPin,
  rememberDidAid,
  rememberSigner,
  savePin,
} from "./peer-pins";

/**
 * `unchecked`: the sender's agent could not be looked up just now.
 * `former_agent`: signed as delivered, for an agent the person no longer has
 * (this browser still holds its key). `sender_gone`: signed as delivered,
 * but the sender's agent no longer exists, so nothing says whose key it is.
 * Neither counts as verified.
 */
export type ReceivedCheck = SenderCheckState | "unchecked" | "former_agent" | "sender_gone";

const RESOLVE_TTL_MS = 5 * 60 * 1000;
const resolved = new Map<string, { at: number; value: Promise<RecipientResolutionResponse | null> }>();

/** The sender's agent, shared by the messages of one page for a few minutes. */
function resolveAgent(aid: string): Promise<RecipientResolutionResponse | null> {
  const hit = resolved.get(aid);
  if (hit && Date.now() - hit.at < RESOLVE_TTL_MS) return hit.value;
  const value = defaultApiClient.resolveRecipient(aid).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) return null;
    resolved.delete(aid);
    throw error;
  });
  resolved.set(aid, { at: Date.now(), value });
  return value;
}

/**
 * Check a received (or own) message. `ownAgents` are the person's agents:
 * the reader is any of them, and an own agent's root is its created-with
 * DID.
 */
export async function checkReceived(
  content: MessageContentResponse,
  ownAgents: Pick<Agent, "aid" | "did">[],
): Promise<ReceivedCheck> {
  const sig = content.signature_v2;
  const readerAids = ownAgents.map((a) => a.aid);
  if (!sig) {
    // A warning when the sender's agent was seen signing, or after the
    // cutoff (docs/40 §15.2); otherwise the old-format note.
    const aid = content.sender_did ? knownAidFor(content.sender_did) : null;
    const check = await checkSender({
      content: content as DeliveredContent,
      readerAids,
      sender: null,
      pin: null,
      signedBefore: !!aid && knownSigner(aid),
    });
    return check.state;
  }
  let sender: RecipientResolutionResponse | null;
  try {
    sender = await resolveAgent(sig.sender_aid);
  } catch {
    return "unchecked";
  }
  if (!contactsOpened()) await loadAddressBook(defaultApiClient).catch(() => undefined);
  const own = ownAgents.find((a) => a.aid === sig.sender_aid);
  const local = loadPin(sig.sender_aid, own?.did);
  const contactRoot = contactForAid(sig.sender_aid)?.root ?? null;
  const pin: DevicePin | null = local ?? (contactRoot ? { root: contactRoot, version: 0 } : null);
  // Sent to an agent since deleted: not the person's any more, but this
  // browser's key opens it. Check it as that agent, and say so; without the
  // key it stays "altered" (a message meant for someone else).
  const former =
    !readerAids.includes(sig.sender_aid) &&
    !readerAids.includes(sig.recipient_aid) &&
    (await hasRecipientPrivateKey(content.recipient_did ?? "").catch(() => false));
  const check = await checkSender({
    content: content as DeliveredContent,
    readerAids: former ? [...readerAids, sig.recipient_aid] : readerAids,
    sender: sender ? { ...sender, encryption_public_key: sender.encryption_public_key ?? "" } : null,
    pin,
    signedBefore: knownSigner(sig.sender_aid),
    history: deviceListHistory,
  });
  if (check.state === "verified") {
    rememberSigner(sig.sender_aid);
    if (content.sender_did) rememberDidAid(content.sender_did, sig.sender_aid);
  }
  const next = pinAfterCheck(pin, check);
  if (next && check.state !== "root_changed" && JSON.stringify(next) !== JSON.stringify(local)) {
    savePin(sig.sender_aid, next);
  }
  // The signature held. With no agent to look up, the missing list says
  // nothing more than that.
  const noAgent = !sender && (check.state === "broken" || check.state === "no_list");
  if (former && (noAgent || check.state === "verified" || check.state === "no_list")) return "former_agent";
  if (noAgent) return "sender_gone";
  return check.state;
}

/**
 * The same check for automatic replies, which know only the shared states
 * and answer only what is verified for this very agent.
 */
export async function checkForAutoReply(
  content: MessageContentResponse,
  agent: Pick<Agent, "aid" | "did">,
): Promise<SenderCheckState | "unchecked"> {
  const state = await checkReceived(content, [agent]);
  return state === "former_agent" ? "altered" : state === "sender_gone" ? "broken" : state;
}

/**
 * Whether a check warns (as opposed to a quiet note, or nothing). A check
 * that could not run just now shows nothing; it runs again next time.
 */
export function receivedWarns(check: ReceivedCheck | undefined): boolean {
  return (
    check !== undefined && check !== "verified" && check !== "no_list" && check !== "unchecked"
  );
}

/** The sender's agent has no device list yet: a quiet note only. */
export function receivedNoList(check: ReceivedCheck | undefined): boolean {
  return check === "no_list";
}

/** No sign of tampering, only of an agent that is gone: said without the red alarm. */
export function receivedGone(check: ReceivedCheck | undefined): boolean {
  return check === "former_agent" || check === "sender_gone";
}
