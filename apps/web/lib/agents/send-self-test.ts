// Send the agent's test to itself (docs/31), from the first-run guide or Home.

import { defaultApiClient } from "../api/client";
import { planSend } from "../crypto/device-wraps";
import { getSigningPrivateKey } from "../crypto/signing-keyring";
import { sendScheduleProposal } from "../protocol/send-propose";
import { selfTestCandidates } from "./self-test";

export async function sendSelfTest(
  agent: { aid: string; did: string },
  t: (key: string) => string,
  mutateAsync: Parameters<typeof sendScheduleProposal>[1],
): Promise<{ messageId: string; recipientDid: string }> {
  const signingPrivateKey = await getSigningPrivateKey(agent.did);
  if (!signingPrivateKey) throw new Error(t("firstRun.test.noKey"));
  // By AID, so a connected computer's key is the one used.
  const resolved = await defaultApiClient.resolveRecipient(agent.aid);
  const plan = await planSend(resolved, agent.aid, agent.did);
  const title = t("firstRun.test.eventTitle");
  const { messageId } = await sendScheduleProposal(
    {
      senderDid: agent.did,
      signingPrivateKey,
      plan,
      subject: title,
      body: t("firstRun.test.body"),
      payload: { event_title: title, candidates: selfTestCandidates(new Date()), required_participants: [] },
    },
    mutateAsync,
  );
  return { messageId, recipientDid: plan.recipient.did };
}
