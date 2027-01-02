// Send the agent's test to itself (docs/31), from the first-run guide or Home.

import { defaultApiClient } from "../api/client";
import { planSend } from "../crypto/device-wraps";
import { getSigningPrivateKey } from "../crypto/signing-keyring";
import { sendScheduleProposal, sendText } from "../protocol/send-propose";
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

/**
 * One ordinary message to the agent itself, for its AI to read (docs/57
 * P1-3). Not a request, so nothing is left for the person to decide. `did`
 * is the device in this browser.
 */
export async function sendReadTest(
  agent: { aid: string; did: string },
  t: (key: string, vars?: Record<string, string>) => string,
  mutateAsync: Parameters<typeof sendText>[1],
  previousWord?: string,
): Promise<{ messageId: string; word: string }> {
  const signingPrivateKey = await getSigningPrivateKey(agent.did);
  if (!signingPrivateKey) throw new Error(t("firstRun.test.noKey"));
  const plan = await planSend(await defaultApiClient.resolveRecipient(agent.aid), agent.aid, agent.did);
  const word = testWord(previousWord);
  const messageId = await sendText(
    {
      senderDid: agent.did,
      signingPrivateKey,
      plan,
      subject: t("connectionCheck.testSubject"),
      body: `${t("connectionCheck.testBody")}\n${t("firstRun.test.wordLine", { word })}`,
    },
    mutateAsync,
  );
  return { messageId, word };
}
