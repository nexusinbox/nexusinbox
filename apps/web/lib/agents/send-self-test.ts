// Send the agent's test to itself (docs/31), from the first-run guide or Home.

import { defaultApiClient } from "../api/client";
import { planSend } from "../crypto/device-wraps";
import { getSigningPrivateKey } from "../crypto/signing-keyring";
import { sendScheduleProposal } from "../protocol/send-propose";
import { selfTestCandidates, testWord } from "./self-test";

export async function sendSelfTest(
  agent: { aid: string; did: string },
  t: (key: string, vars?: Record<string, string>) => string,
  mutateAsync: Parameters<typeof sendScheduleProposal>[1],
  previousWord?: string,
): Promise<{ messageId: string; recipientDid: string; word: string }> {
  const signingPrivateKey = await getSigningPrivateKey(agent.did);
  if (!signingPrivateKey) throw new Error(t("firstRun.test.noKey"));
  // By AID, so a connected computer's key is the one used.
  const resolved = await defaultApiClient.resolveRecipient(agent.aid);
  const plan = await planSend(resolved, agent.aid, agent.did);
  const title = t("firstRun.test.eventTitle");
  // Only in the encrypted body: an AI that says it has opened this message.
  const word = testWord(previousWord);
  const { messageId } = await sendScheduleProposal(
    {
      senderDid: agent.did,
      signingPrivateKey,
      plan,
      subject: title,
      body: `${t("firstRun.test.body")}\n${t("firstRun.test.wordLine", { word })}`,
      payload: { event_title: title, candidates: selfTestCandidates(new Date()), required_participants: [] },
    },
    mutateAsync,
  );
  return { messageId, recipientDid: plan.recipient.did, word };
}
