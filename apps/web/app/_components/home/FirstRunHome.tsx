"use client";

// Home before the first conversation (docs/49 stage 2): three steps beside
// the drawing, which grows as they are done. What is done comes from the
// records (lib/home/first-run.ts); nothing is published before the person
// has read what becomes visible.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { sendSelfTest } from "../../../lib/agents/send-self-test";
import { defaultApiClient } from "../../../lib/api/client";
import { useMessagesQuery, useSendMessageMutation, useUpdateAgentMutation } from "../../../lib/api/hooks";
import type { Agent, MessageIndexEntry } from "../../../lib/api/types";
import { firstSteps, selfTestRow, type FirstStep } from "../../../lib/home/first-run";
import { useTranslation } from "../../../lib/i18n";
import { decryptMessageBody } from "../../../lib/inbox/decrypt-message";
import { conversationsHref } from "../../../lib/url/conversations";
import { AgentSharePanel } from "../AgentSharePanel";
import { HOME_LISTS, LivingCircle } from "../LivingCircle";

const ARRIVAL_TIMEOUT_MS = 60_000;
/** The server's limit for an agent's bio. */
const BIO_MAX = 160;

function useFirstSteps(agent: Agent, awaited: string | null = null) {
  // While the test is on its way, look often; the drawing reads the same list.
  const inbox = useMessagesQuery(HOME_LISTS.inbox, {
    refetchInterval: (data) => (awaited && !data?.messages.some((m) => m.id === awaited) ? 2_000 : false),
  });
  const messages = inbox.data?.messages ?? [];
  return { ...firstSteps(agent, messages), messages };
}

export function FirstRunDrawing({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { done, messages } = useFirstSteps(agent);
  const test = selfTestRow(agent, messages);
  const say = done.share ? "sayShare" : done.test ? "sayTest" : done.card ? "sayCard" : null;
  return (
    <section className="circle-home" aria-label={t("circle.title")} data-testid="first-home-drawing">
      <LivingCircle
        center={agent.label}
        legend={false}
        say={say ? t(`firstHome.${say}`) : undefined}
        points={[
          test
            ? { key: "test", did: agent.did, name: t("firstRun.test.eventTitle"), mark: "done", note: t("firstHome.arrived") }
            : { key: "test", did: "", name: "", ghost: true },
          done.share
            ? { key: "next", did: "", name: t("firstHome.next"), icon: "+", note: t("firstHome.open"), ghost: true }
            : { key: "next", did: "", name: "", ghost: true },
          { key: "g3", did: "", name: "", ghost: true },
          { key: "g4", did: "", name: "", ghost: true },
        ]}
        select={() => router.push(conversationsHref({ with: agent.did, as: agent.did }))}
      />
    </section>
  );
}

export function FirstRunHead({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const ready = useFirstSteps(agent).current === null;
  return (
    <div className="first-head">
      <h2>{t(ready ? "firstHome.readyTitle" : "firstHome.title")}</h2>
      <p>{t(ready ? "firstHome.readySub" : "firstHome.sub")}</p>
    </div>
  );
}

export function FirstRunSteps({ agent }: { agent: Agent }) {
  // The test sent from here, until it arrives or the wait is given up.
  const [awaited, setAwaited] = useState<string | null>(null);
  const steps = useFirstSteps(agent, awaited);
  const arrived = steps.messages.find((m) => m.id === awaited) ?? null;
  return (
    <ol className="home-box first-steps" data-testid="first-home-steps">
      <CardStep agent={agent} done={steps.done.card} current={steps.current} />
      <TestStep agent={agent} done={steps.done.test} current={steps.current} arrived={arrived} awaited={awaited} setAwaited={setAwaited} />
      <ShareStep agent={agent} done={steps.done.share} current={steps.current} />
    </ol>
  );
}

function Step({
  step,
  n,
  done,
  current,
  children,
}: {
  step: FirstStep;
  n: number;
  done: boolean;
  current: FirstStep | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <li
      className={"first-step" + (done ? " done" : current === step ? " now" : "")}
      aria-current={current === step ? "step" : undefined}
      data-testid={`first-step-${step}`}
      data-done={done}
    >
      <span className="first-num" aria-hidden="true">
        {done ? "✓" : n}
      </span>
      <div>
        <strong>{t(`firstHome.${step}.title`)}</strong>
        {done ? <span className="sr-only"> {t("firstHome.done")}</span> : <p className="home-muted">{t(`firstHome.${step}.desc`)}</p>}
        {children}
      </div>
    </li>
  );
}

/** The step to do next stands out; the others can be done in any order. */
const buttonClass = (step: FirstStep, current: FirstStep | null) => (current === step ? "home-btn primary" : "home-link");

function CardStep({ agent, done, current }: { agent: Agent; done: boolean; current: FirstStep | null }) {
  const { t } = useTranslation();
  const updateAgent = useUpdateAgentMutation();
  const [open, setOpen] = useState(false);
  const [bio, setBio] = useState("");
  const [failed, setFailed] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!bio.trim()) return;
    setFailed(false);
    try {
      await updateAgent.mutateAsync({ id: agent.id, body: { bio: bio.trim() } });
      setOpen(false);
    } catch {
      setFailed(true);
    }
  };
  return (
    <Step step="card" n={1} done={done} current={current}>
      {done ? null : open ? (
        <form className="first-form" onSubmit={(event) => void save(event)}>
          <textarea
            className="input"
            rows={2}
            maxLength={BIO_MAX}
            autoFocus
            aria-label={t("agents.bioLabel")}
            placeholder={t("firstHome.card.placeholder")}
            value={bio}
            onChange={(event) => setBio(event.target.value)}
          />
          <p className="home-note">{t("firstHome.card.visible")}</p>
          <div className="home-acts">
            <button type="submit" className="home-btn primary" disabled={!bio.trim() || updateAgent.isPending}>
              {t("firstHome.card.save")}
            </button>
            <button type="button" className="home-link" onClick={() => setOpen(false)}>
              {t("home.item.close")}
            </button>
          </div>
          {failed ? <Failed>{t("firstHome.card.failed")}</Failed> : null}
        </form>
      ) : (
        <div className="home-acts">
          <Link href={`/settings/agents?agent=${encodeURIComponent(agent.did)}`} className={buttonClass("card", current)}>
            {t("firstHome.card.askAi")}
          </Link>
          <button type="button" className="home-link" onClick={() => setOpen(true)}>
            {t("firstHome.card.button")}
          </button>
        </div>
      )}
    </Step>
  );
}

function TestStep({
  agent,
  done,
  current,
  arrived,
  awaited,
  setAwaited,
}: {
  agent: Agent;
  done: boolean;
  current: FirstStep | null;
  arrived: MessageIndexEntry | null;
  awaited: string | null;
  setAwaited: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const sendMessage = useSendMessageMutation();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<"ok" | "no" | null>(null);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      setAwaited((await sendSelfTest(agent, t, sendMessage.mutateAsync)).messageId);
    } catch (err) {
      setError(t("firstRun.test.failed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (!awaited || arrived) return;
    const id = setTimeout(() => {
      setAwaited(null);
      setError(t("firstRun.test.timeout"));
    }, ARRIVAL_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [awaited, arrived, setAwaited, t]);

  // The test the person just sent is opened once, to say whether this browser can read it.
  const looked = useRef<string | null>(null);
  useEffect(() => {
    if (!arrived || looked.current === arrived.id) return;
    looked.current = arrived.id;
    void defaultApiClient
      .getMessageContent(arrived.id)
      .then((content) => decryptMessageBody(content, arrived, false, [agent.did]))
      .then((opened) => opened.state === "readable")
      .catch(() => false)
      .then((ok) => setRead(ok ? "ok" : "no"));
  }, [arrived, agent.did]);

  const waiting = sending || (awaited !== null && !arrived);
  return (
    <Step step="test" n={2} done={done} current={current}>
      {done ? null : (
        <button type="button" className={buttonClass("test", current)} disabled={waiting} onClick={() => void send()}>
          {sending ? t("firstRun.test.sending") : waiting ? t("firstRun.test.waiting") : error ? t("firstRun.test.retry") : t("firstHome.test.button")}
        </button>
      )}
      <p className="home-note" role="status" data-testid="first-test-result">
        {read ? t(read === "ok" ? "firstHome.test.readable" : "firstHome.test.unreadable") : null}
      </p>
      {error && !done ? <Failed>{error}</Failed> : null}
    </Step>
  );
}

function ShareStep({ agent, done, current }: { agent: Agent; done: boolean; current: FirstStep | null }) {
  const { t } = useTranslation();
  const updateAgent = useUpdateAgentMutation();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const publish = async () => {
    setFailed(false);
    try {
      await updateAgent.mutateAsync({ id: agent.id, body: { share_enabled: true } });
    } catch {
      setFailed(true);
    }
  };
  return (
    <Step step="share" n={3} done={done} current={current}>
      <button type="button" className={open || done ? "home-link" : buttonClass("share", current)} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {t(open ? "home.item.close" : done ? "firstHome.share.show" : "firstHome.share.button")}
      </button>
      {!open ? null : done ? (
        <AgentSharePanel agent={agent} />
      ) : (
        <div className="home-expand">
          {/* What becomes visible, before anything does. */}
          <span>{t("share.invitePublicNote")}</span>
          <div className="home-acts">
            <button type="button" className="home-btn primary" disabled={updateAgent.isPending} onClick={() => void publish()}>
              {t("share.inviteCreate")}
            </button>
          </div>
          {failed ? <Failed>{t("share.failed")}</Failed> : null}
        </div>
      )}
    </Step>
  );
}

function Failed({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="home-note first-failed">
      {children}
    </p>
  );
}
