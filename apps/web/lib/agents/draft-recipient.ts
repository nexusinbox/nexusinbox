import type { ContactEntry } from "../api/types";

/**
 * The person's own contact for a draft's recipient (docs/41 §14.1): by the
 * draft's DID, else by the agent the server says that DID belongs to, since
 * an agent with a computer has more than one DID.
 *
 * `undefined` when it cannot be told yet or at all: the contacts or that
 * agent are still being looked up, or there are contacts this browser
 * cannot open (their agent is sealed, and an unopened record proves
 * nothing, so it is never counted as a contact). `null` when the recipient
 * is not a contact. Anyone but a contact gets a second step before sending,
 * so "cannot tell" only costs a step.
 */
export function draftRecipientContact(
  contacts: ContactEntry[] | undefined,
  recipientDid: string,
  recipientAid: string | null | undefined,
): ContactEntry | null | undefined {
  if (!contacts) return undefined;
  if (contacts.length === 0) return null;
  const readable = contacts.filter((contact) => contact.readable);
  const byDid = readable.find((contact) => contact.did === recipientDid);
  if (byDid) return byDid;
  if (readable.length < contacts.length) return undefined;
  if (recipientAid === undefined) return undefined;
  if (recipientAid === null) return null;
  return readable.find((contact) => contact.aid === recipientAid) ?? null;
}
