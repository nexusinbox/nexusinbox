"use client";

// Whether a connected AI app can be used (docs/57 P1): first the connection
// alone, then one message sent to oneself. The person says what the AI
// answered; each answer leads to one next thing to do. Nothing is kept: the
// word and the result are gone with the page.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { addressRequest, needsMeRequest, readTestRequest } from "../../lib/agents/ai-requests";
import { localDeviceDid } from "../../lib/agents/local-device";
import { sendReadTest } from "../../lib/agents/send-self-test";
import { defaultApiClient } from "../../lib/api/client";
import { queryKeys, useSendMessageMutation } from "../../lib/api/hooks";
import type { Agent, OAuthGrant } from "../../lib/api/types";
import { keepDevicesUpToDate } from "../../lib/home/device-attention";
import { useTranslation } from "../../lib/i18n";
import { CommandLine } from "./AgentSetup";
import { AskAi } from "./AskAi";

type Step = "connection" | "tools" | "later" | "wrong" | "send" | "word" | "same" | "other";

export function ConnectionCheck({ agent, grant, onClose }: { agent: Agent; grant: OAuthGrant; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sendMessage = useSendMessageMutation();
  const app = grant.client_name;
  const [step, setStep] = useState<Step>("connection");
  const [test, setTest] = useState<{ messageId: string; word: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastWord = useRef<string | undefined>(undefined);
  // The device in this browser; without one it cannot send the test.
  const [device, setDevice] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    void localDeviceDid(agent).then((did) => {
      if (!gone) setDevice(did);
    });
    return () => {
      gone = true;
    };
  }, [agent]);

  const heading = useRef<HTMLParagraphElement | null>(null);
  const go = (next: Step) => {
    setStep(next);
    heading.current?.focus();
  };

  const send = async () => {
    if (!device || sending) return;
    setSending(true);
    setError(null);
    // A new test forgets the last one and its result, also when sending fails.
    setTest(null);
    go("send");
    try {
      // As in the first-run guide: nothing can be sent without a signed device list.
      const { agents } = await defaultApiClient.listAgents();
      if (await keepDevicesUpToDate(agents.filter((a) => a.id === agent.id))) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.agents() });
      }
      const sent = await sendReadTest({ aid: agent.aid, did: device }, t, sendMessage.mutateAsync, lastWord.current);
      lastWord.current = sent.word;
      setTest(sent);
      go("word");
    } catch (err) {
      setError(t("firstRun.test.failed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setSending(false);
    }
  };

  const connectionText = addressRequest(t, agent.aid);
  const readText = test ? readTestRequest(t, { aid: agent.aid, messageId: test.messageId }) : null;
  const needsMeText = needsMeRequest(t, agent.aid);
  const button = (label: string, onClick: () => void, primary = false) => (
    <button className={primary ? "btn primary" : "btn"} type="button" onClick={onClick}>
      {label}
    </button>
  );
  const close = (primary = false) => button(t("connectionCheck.close"), onClose, primary);
  const again = (
    <div className="conn-acts">
      {button(t("connectionCheck.again"), () => go("connection"), true)}
      {close()}
    </div>
  );
  const problem = (what: string, next: string, more: ReactNode) => (
    <>
      <p className="conn-warn">{what}</p>
      <p>
        <b>{t("connectionCheck.next")}</b> {next}
      </p>
      {more}
      {again}
    </>
  );
  const needsMe = needsMeText ? (
    <AskAi text={needsMeText} label={t("connectionCheck.needsMeCopy")} testId="check-needs-me" />
  ) : null;

  let body: ReactNode;
  if (step === "connection") {
    body = (
      <>
        <p>
          <b>{t("connectionCheck.step1")}</b>
        </p>
        <p className="conn-muted">{t("connectionCheck.step1Sub", { app })}</p>
        {connectionText ? <AskAi text={connectionText} label={t("connectionCheck.step1Copy")} primary testId="check-ask-connection" /> : null}
        <p className="conn-q">{t("connectionCheck.answer", { app })}</p>
        <div className="conn-answers">
          {button(t("connectionCheck.answerOk"), () => go("send"))}
          {button(t("connectionCheck.answerTools"), () => go("tools"))}
          {button(t("connectionCheck.answerLater"), () => go("later"))}
          {button(t("connectionCheck.answerWrong"), () => go("wrong"))}
        </div>
        <div className="conn-acts">{close()}</div>
      </>
    );
  } else if (step === "tools") {
    body = problem(
      t("connectionCheck.tools", { app }),
      t("connectionCheck.toolsNext", { app }),
      <>
        <p className="conn-muted">{t("connectionCheck.toolsSub")}</p>
        <details>
          <summary>{t("connectionCheck.toolsStill")}</summary>
          <p className="conn-muted">{t("connectionCheck.toolsStillSub", { app })}</p>
        </details>
      </>,
    );
  } else if (step === "later") {
    body = problem(
      t("connectionCheck.later"),
      t("connectionCheck.laterNext"),
      <p className="conn-muted">{t("connectionCheck.laterSub")}</p>,
    );
  } else if (step === "wrong") {
    body = problem(
      t("connectionCheck.wrong", { app }),
      t("connectionCheck.wrongNext", { app }),
      <>
        <CommandLine command={grant.resource} testId="check-url" />
        <p className="conn-muted">{t("connectionCheck.wrongSub", { app })}</p>
      </>,
    );
  } else if (step === "send") {
    body = (
      <>
        <p>
          <b>{t("connectionCheck.step2")}</b>
        </p>
        {device === null ? (
          <>
            <p>{t("connectionCheck.noKey", { agent: agent.label })}</p>
            <p className="conn-muted">{t("connectionCheck.noKeySub")}</p>
            {needsMe}
            <div className="conn-acts">{close()}</div>
          </>
        ) : (
          <>
            <p className="conn-muted">{t("connectionCheck.step2Sub", { app })}</p>
            {error ? (
              <p className="conn-warn" role="alert">
                {error}
              </p>
            ) : null}
            <div className="conn-acts">
              <button className="btn primary" type="button" onClick={() => void send()} disabled={sending || !device}>
                {sending ? t("firstRun.test.sending") : t("connectionCheck.send")}
              </button>
              {close()}
            </div>
          </>
        )}
      </>
    );
  } else if (step === "word" && test && readText) {
    body = (
      <>
        <p>
          <b>{t("connectionCheck.step2")}</b>
        </p>
        <p className="ask-ai-word">
          <span>{t("firstRun.check.word")}</span>
          <b data-testid="check-word">{test.word}</b>
        </p>
        <AskAi text={readText} label={t("firstRun.check.aiReadCopy")} primary testId="check-ask-read" />
        <p className="conn-q">{t("connectionCheck.wordAsk", { app })}</p>
        <div className="conn-acts">
          {button(t("firstRun.check.wordSame"), () => go("same"))}
          {button(t("firstRun.check.wordOther"), () => go("other"))}
        </div>
      </>
    );
  } else if (step === "same") {
    body = (
      <>
        <p className="conn-ok">
          <b>{t("connectionCheck.same", { app })}</b>
          <br />
          {t("connectionCheck.sameSub")}
        </p>
        {grant.scope.includes("inbox.draft") ? <p className="conn-muted">{t("connectionCheck.sameDraft")}</p> : null}
        <div className="conn-acts">
          {close(true)}
          {button(t("connectionCheck.sendNew"), () => void send())}
        </div>
        <p className="conn-muted">{t("connectionCheck.sendNewSub")}</p>
        <div className="conn-check" data-testid="check-missed">
          <p>
            <b>{t("connectionCheck.missed")}</b>
          </p>
          <p>{t("connectionCheck.missedSub")}</p>
          {needsMe}
          <details>
            <summary>{t("connectionCheck.routine")}</summary>
            <ul>
              <li>{t("connectionCheck.routine1")}</li>
              <li>{t("connectionCheck.routine2")}</li>
              <li>{t("connectionCheck.routine3")}</li>
            </ul>
          </details>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <p className="conn-warn">{t("connectionCheck.other")}</p>
        <p>
          <b>{t("connectionCheck.next")}</b> {t("connectionCheck.otherNext", { app })}
        </p>
        <div className="conn-acts">
          {button(t("connectionCheck.sendNew"), () => void send(), true)}
          {close()}
        </div>
        <details>
          <summary>{t("connectionCheck.otherStill")}</summary>
          <ul>
            <li>{t("firstRun.check.aiOther1")}</li>
            <li>{t("connectionCheck.otherStill2", { app })}</li>
          </ul>
        </details>
      </>
    );
  }
  return (
    <div className="conn-check" data-testid="connection-check" data-step={step}>
      <p className="item-title" ref={heading} tabIndex={-1}>
        {t("connectionCheck.open")}
      </p>
      <div aria-live="polite">{body}</div>
    </div>
  );
}
