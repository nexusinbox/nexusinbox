"use client";

// First-run guide (docs/41 §5, mock docs/41_stage_b_onboarding_mock.html):
// choose the AI, create the address, connect the AI, choose what to leave
// to it, try it, and see what is ready. Picking up again is decided from
// the server and this browser's keys (lib/onboarding/flow.ts). Only AI
// tools checked end to end can be chosen (docs/41 §5.2.1).

import { needsReauth, ReauthNotice } from "../_components/ReauthNotice";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AutoReplyPresetChoices,
  ChoiceCard,
  CommandLine,
  ConnectComputer,
  ErrorLine,
  PRESET_TEXT,
  STRONG,
  useApplyAutoReplyPreset,
} from "../_components/AgentSetup";
import { AppShell } from "../_components/AppShell";
import { AskAi } from "../_components/AskAi";
import { useNow } from "../_components/AgentStatusCard";
import { ContactCard } from "../_components/ContactCard";
import { TrialCardFields } from "../_components/TrialCard";
import { CardInvite, useCardState } from "../_components/CardInvite";
import { InviteCard, useInviteName } from "../_components/InviteCard";
import { cloudAccessStatus, computerStatus, parseServerTime } from "../../lib/agents/agent-status";
import { addRequest, addressRequest, checkedMcpUrl, mcpAddCommand, readTestRequest } from "../../lib/agents/ai-requests";
import { type AutoReplyPreset } from "../../lib/agents/auto-reply-presets";
import { createAgentWithLocalKeys } from "../../lib/agents/create-agent";
import { sendSelfTest } from "../../lib/agents/send-self-test";
import { selfTestSettled, selfTestState, type SelfTestState } from "../../lib/agents/self-test";
import { defaultApiClient } from "../../lib/api/client";
import {
  queryKeys,
  useAgentCredentialsQuery,
  useAgentsQuery,
  useCreateAgentMutation,
  useOAuthGrantsQuery,
  useSendMessageMutation,
  useSetCloudAccessMutation,
  useUpdateAgentMutation,
} from "../../lib/api/hooks";
import type { Agent, AgentCredential, MessageIndexEntry } from "../../lib/api/types";
import { hasSigningPrivateKeyMaterial } from "../../lib/crypto/signing-keyring";
import { acknowledgeDevicesAfterConnect, keepDevicesUpToDate } from "../../lib/home/device-attention";
import { EMPTY_CARD, loadCardDraft, saveCardDraft } from "../../lib/agents/card";
import { useTranslation } from "../../lib/i18n";
import { clearTrialCard, updateTrialCard, useTrialCard, type TrialCard } from "../../lib/onboarding/trial-card";
import { decryptMessageBody } from "../../lib/inbox/decrypt-message";
import { appGrant, isApp, usableGrants } from "../../lib/onboarding/grant";
import { agentComputers, guideComputer } from "../../lib/onboarding/guide-computer";
import { agentHref } from "../../lib/url/agents";
import { onboardingHref, parseAi, resumeStep, stepsFor, type OnboardingAi, type Step } from "../../lib/onboarding/flow";

type Screen = Step | "mobile" | "resume" | "elsewhere";
type NewAgent = { id: string; aid: string; did: string; label: string };
/** What the person saw when comparing the AI's answer with the code word. */
type AiRead = "same" | "other";
/** Where the automatic reply ended up: only accepted_pc means one was sent. */
type AutoResult = "skipped" | "not_yet" | SelfTestState;
/** The one test message being followed. Kept in memory only, its word included. */
type Attempt = {
  messageId: string;
  recipientDid: string;
  word: string;
  /** The AI's permission when it was sent: with another one, it is not this test's reader. */
  grantId: string | null;
};

const POLL_MS = 2000;
// How long the test waits for the message and the setting to apply, and
// for a connected computer to answer (its executor runs every 30 s).
const ARRIVAL_TIMEOUT_MS = 60_000;
const COMPUTER_REPLY_TIMEOUT_MS = 180_000;
// While connecting, look for the computer and the AI's permission this often.
const CONNECT_POLL_MS = 5000;

/** The AI's name as the person knows it. */
const AI_NAME: Record<Exclude<OnboardingAi, "web">, string> = { claude_code: "Claude Code" };

/** A phone: connecting an AI needs a computer, so stop before creating anything (docs/41 §5.3). */
function isPhone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(pointer: coarse) and (max-width: 820px)").matches;
}

/**
 * The test sent to oneself. Sending another forgets the last one and what
 * was found with it, also when sending fails.
 */
function useTestAttempt(agent: NewAgent | null, grantId: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sendMessage = useSendMessageMutation();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [aiRead, setAiRead] = useState<AiRead | null>(null);
  const [autoResult, setAutoResult] = useState<AutoResult | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const lastWord = useRef<string | undefined>(undefined);

  const send = async () => {
    if (!agent || busy.current) return;
    busy.current = true;
    setSending(true);
    setError(null);
    setAttempt(null);
    setAiRead(null);
    setAutoResult(null);
    try {
      // Home signs a new agent's device list; whoever has not been there
      // yet has none, and nothing can be sent without it.
      const { agents } = await defaultApiClient.listAgents();
      if (await keepDevicesUpToDate(agents.filter((a) => a.id === agent.id))) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.agents() });
      }
      const test = await sendSelfTest(agent, t, sendMessage.mutateAsync, lastWord.current);
      lastWord.current = test.word;
      setAttempt({ ...test, grantId });
    } catch (err) {
      setError(t("firstRun.test.failed", { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const current = attempt?.grantId === grantId ? attempt : null;
  return {
    attempt: current,
    aiRead: current ? aiRead : null,
    autoResult: current ? autoResult : null,
    sending,
    error,
    send,
    setAiRead,
    setAutoResult,
  };
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={null}>
      <OnboardingFlow />
    </Suspense>
  );
}

function OnboardingFlow() {
  const { t } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const agentsQuery = useAgentsQuery();
  const grantsQuery = useOAuthGrantsQuery();
  const credentialsQuery = useAgentCredentialsQuery();

  const resumeId = searchParams.get("agent");
  // An address to write to once the agent exists (from 新しい会話 opened
  // by a shared intro page, docs/36). Only agent addresses are kept.
  const withParam = searchParams.get("with")?.trim() ?? "";
  const keepWith = withParam.startsWith("aid:ai:") ? withParam : "";
  const returnTo = keepWith ? `/compose?with=${encodeURIComponent(keepWith)}` : null;

  const [screen, setScreen] = useState<Screen | null>(null);
  const [resumeAt, setResumeAt] = useState<Step>("replies");
  const [ai, setAi] = useState<OnboardingAi | null>(parseAi(searchParams.get("ai")));
  const [agent, setAgent] = useState<NewAgent | null>(null);
  const [preset, setPreset] = useState<AutoReplyPreset>("manual");
  // An app the person says is the one just allowed, whatever it calls itself.
  const [pickedGrant, setPickedGrant] = useState<string | null>(null);
  // The one computer being set up; only the person changes it.
  const [keptPc, setKeptPc] = useState<string | null>(searchParams.get("pc"));
  // Back from the World ID check asked for while connecting.
  const [checked, setChecked] = useState(searchParams.get("checked") === "1");

  // A card tried before signing in (docs/55) starts at the first agent's
  // name, on the web. Someone who has an agent already makes no use of it here.
  const trial = useTrialCard();
  const [fromCard, setFromCard] = useState<TrialCard | "late" | null>(null);
  const [aiSkipped, setAiSkipped] = useState(false);
  const [ownerFailed, setOwnerFailed] = useState(false);
  const [designFailed, setDesignFailed] = useState(false);
  useEffect(() => {
    if (resumeId || screen !== null || trial === undefined) return;
    if (trial !== null && !agentsQuery.isFetched) return;
    if (trial === null || agentsQuery.data?.agents.length !== 0) return setScreen("ai");
    setFromCard(trial);
    if (ai) return setScreen("ai");
    setAi("web");
    setAiSkipped(true);
    setScreen("name");
  }, [resumeId, screen, trial, agentsQuery.isFetched, agentsQuery.data, ai]);

  // Picking up again after a reload or a later visit: from the server's
  // agents and permissions and this browser's keys, never a flag kept here.
  useEffect(() => {
    if (agent || !resumeId || !agentsQuery.data || !grantsQuery.isFetched || !credentialsQuery.isFetched) return;
    const found = agentsQuery.data.agents.find((a) => a.id === resumeId);
    if (!found) {
      setScreen("ai");
      return;
    }
    let cancelled = false;
    void hasSigningPrivateKeyMaterial(found.did).then((keyHere) => {
      if (cancelled) return;
      setAgent({ id: found.id, aid: found.aid, did: found.did, label: found.label });
      const pc = guideComputer(agentComputers(credentialsQuery.data?.credentials, found.aid), keptPc, Date.now());
      const at = resumeStep({
        ai,
        keyHere,
        allowed:
          ai !== null && ai !== "web" && appGrant(usableGrants(grantsQuery.data?.grants, pc ? [pc] : [], found.aid), AI_NAME[ai]) !== null,
      });
      if (at === "elsewhere" || at === "ai") {
        setScreen(at);
      } else if (at === "connect" && checked) {
        // Straight back to what the check was for; reloading later is an
        // ordinary return.
        setScreen(at);
        router.replace(onboardingHref({ agent: found.id, ai, with: keepWith }));
      } else {
        setResumeAt(at);
        setScreen("resume");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [agent, resumeId, agentsQuery.data, grantsQuery.isFetched, grantsQuery.data, credentialsQuery.isFetched, credentialsQuery.data, ai, keptPc, checked, router, keepWith]);

  const flow = stepsFor(ai ?? "claude_code", aiSkipped);
  const isStep = (s: Screen | null): s is Step => s !== null && (flow as string[]).includes(s);
  const next = (from: Step): Step => flow[Math.min(flow.indexOf(from) + 1, flow.length - 1)];
  const go = (s: Screen) => {
    if (s === "ai") setAiSkipped(false);
    setScreen(s);
    window.scrollTo({ top: 0 });
  };

  const computers = agent ? agentComputers(credentialsQuery.data?.credentials, agent.aid) : [];
  const pc = guideComputer(computers, keptPc, Date.now());
  const pcId = pc?.credential_id ?? null;
  useEffect(() => {
    if (pcId) setKeptPc(pcId);
  }, [pcId]);
  const granted =
    agent && ai && ai !== "web"
      ? appGrant(usableGrants(grantsQuery.data?.grants, pc ? [pc] : [], agent.aid), AI_NAME[ai], pickedGrant)
      : null;
  const aiName = granted && ai && ai !== "web" ? (isApp(granted, AI_NAME[ai]) ? AI_NAME[ai] : granted.client_name) : null;
  const test = useTestAttempt(agent, granted?.id ?? null);

  return (
    <AppShell title={t("firstRun.title")} activePath="/onboarding">
      <section style={{ padding: 24, maxWidth: 640 }} data-testid="first-run">
        {isStep(screen) ? <StepBar position={flow.indexOf(screen) + 1} total={flow.length} /> : null}

        {ownerFailed ? (
          <p className="agent-missing" role="alert" style={{ marginBottom: 14 }}>
            {t("trial.ownerFailed")}
          </p>
        ) : null}
        {designFailed ? (
          <p className="agent-missing" role="alert" style={{ marginBottom: 14 }}>
            {t("trial.designFailed")}
          </p>
        ) : null}

        {screen === "ai" ? (
          <AiStep
            ai={ai}
            onChange={setAi}
            onNext={() => {
              if (ai !== "web" && isPhone()) return go("mobile");
              if (!agent) return go("name");
              go(ai === "web" ? "replies" : "connect");
            }}
          />
        ) : null}

        {screen === "mobile" ? (
          <MobileStep
            href={onboardingHref({ ai, with: keepWith })}
            invited={keepWith !== ""}
            onWebOnly={() => {
              setAi("web");
              go("name");
            }}
            onRechoose={() => go("ai")}
          />
        ) : null}

        {screen === "name" ? (
          <NameStep
            key={fromCard ? "card" : "plain"}
            trial={fromCard}
            onCardChange={(card) => {
              setFromCard(card);
              updateTrialCard(card);
            }}
            onBack={aiSkipped ? undefined : () => go("ai")}
            onDecline={() => {
              clearTrialCard();
              setFromCard(null);
              setAi(null);
              go("ai");
            }}
            onConnectFirst={
              aiSkipped
                ? () => {
                    setAi("claude_code");
                    go("ai");
                  }
                : undefined
            }
            onCreated={(created, saved) => {
              clearTrialCard();
              setOwnerFailed(!saved.owner);
              setDesignFailed(!saved.design);
              setAgent(created);
              router.replace(onboardingHref({ agent: created.id, ai, with: keepWith }));
              go(next("name"));
            }}
          />
        ) : null}

        {screen === "connect" && agent && ai && ai !== "web" ? (
          <ConnectStep
            agent={agent}
            aiName={AI_NAME[ai]}
            computers={computers}
            pc={pc}
            onPickPc={setKeptPc}
            pickedGrant={pickedGrant}
            onPickGrant={setPickedGrant}
            checked={checked}
            onCheckUsed={() => setChecked(false)}
            returnTo={onboardingHref({ agent: agent.id, ai, with: keepWith, pc: pcId ?? undefined, checked: true })}
            onBack={() => go("ai")}
            onNext={() => go("replies")}
          />
        ) : null}

        {screen === "replies" && agent ? (
          <RepliesStep
            agent={agent}
            preset={preset}
            onChange={setPreset}
            onBack={() => go(ai === "web" ? "ai" : "connect")}
            onNext={() => go("test")}
          />
        ) : null}

        {screen === "test" && agent ? (
          <TestStep
            key={test.attempt?.messageId ?? "none"}
            agent={agent}
            test={test}
            where={pc ? "pc" : "browser"}
            preset={preset}
            aiName={aiName}
            onBack={() => go("replies")}
            onNext={() => go("done")}
          />
        ) : null}

        {screen === "done" && agent ? (
          <DoneStep
            agent={agent}
            aiName={aiName}
            aiRead={test.aiRead}
            preset={preset}
            autoResult={test.autoResult}
            designFailed={designFailed}
            onConnectAi={() => {
              setAi("claude_code");
              go("connect");
            }}
            onCheckAgain={() => go("test")}
            onSendNew={() => {
              void test.send();
              go("test");
            }}
            onReturn={returnTo ? () => router.push(returnTo) : undefined}
          />
        ) : null}

        {screen === "resume" && agent ? (
          <ResumeStep
            agent={agent}
            ai={ai}
            at={resumeAt}
            onContinue={() => go(resumeAt)}
            onLater={() => router.push("/")}
          />
        ) : null}

        {screen === "elsewhere" && agent ? <ElsewhereStep agent={agent} /> : null}
      </section>
    </AppShell>
  );
}

// --- steps -------------------------------------------------------------------

function AiStep({
  ai,
  onChange,
  onNext,
}: {
  ai: OnboardingAi | null;
  onChange: (ai: OnboardingAi) => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const needsPc = <span style={{ display: "block", color: "var(--warn)", fontWeight: 700 }}>{t("firstRun.ai.needsPc")}</span>;
  return (
    <div className="panel">
      <StepHeading title={t("firstRun.ai.title")} desc={t("firstRun.ai.desc")} />
      <Note>{t("firstRun.ai.pcNote")}</Note>
      <div role="radiogroup" style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
        <ChoiceCard selected={false} onSelect={() => undefined} disabled title={t("firstRun.ai.museTitle")} badge={t("firstRun.ai.checking")} testId="first-run-ai-muse">
          {needsPc}
          {t("firstRun.ai.checkingDesc")}
        </ChoiceCard>
        <ChoiceCard selected={false} onSelect={() => undefined} disabled title={t("firstRun.ai.desktopTitle")} badge={t("firstRun.ai.checking")} testId="first-run-ai-desktop">
          {needsPc}
          {t("firstRun.ai.checkingDesc")}
        </ChoiceCard>
        <ChoiceCard selected={ai === "claude_code"} onSelect={() => onChange("claude_code")} title={t("firstRun.ai.codeTitle")} testId="first-run-ai-claude-code">
          {needsPc}
          {t("firstRun.ai.codeDesc")}
        </ChoiceCard>
        <ChoiceCard selected={ai === "web"} onSelect={() => onChange("web")} title={t("firstRun.ai.webTitle")} badge={t("firstRun.ai.webBadge")} testId="first-run-ai-web">
          {t("firstRun.ai.webDesc")}
        </ChoiceCard>
      </div>
      <p className="item-sub" style={{ marginTop: 12 }}>
        {t("firstRun.ai.others")}{" "}
        <Link href="/help#ai" style={{ color: "var(--primary)", fontWeight: 600 }}>
          {t("firstRun.ai.othersLink")}
        </Link>
      </p>
      <Actions>
        <button className="btn primary" type="button" onClick={onNext} disabled={!ai} data-testid="first-run-next">
          {t("firstRun.next")}
        </button>
      </Actions>
    </div>
  );
}

function MobileStep({
  href,
  invited,
  onWebOnly,
  onRechoose,
}: {
  href: string;
  invited: boolean;
  onWebOnly: () => void;
  onRechoose: () => void;
}) {
  const { t } = useTranslation();
  const url = typeof window === "undefined" ? href : `${window.location.origin}${href}`;
  return (
    <div className="panel" data-testid="first-run-mobile">
      <StepHeading title={t("firstRun.mobile.title")} desc={t("firstRun.mobile.desc")} />
      <ol style={STEPS}>
        <li>
          <span style={STRONG}>{t("firstRun.mobile.step1")}</span>
          <CommandLine command={url} />
          <span className="item-sub">{t("firstRun.mobile.step1Note")}</span>
        </li>
        <li>
          <span style={STRONG}>{t("firstRun.mobile.step2")}</span>
          <span className="item-sub" style={{ display: "block" }}>
            {t("firstRun.mobile.step2Note")}
            {invited ? ` ${t("firstRun.mobile.step2Invite")}` : ""}
          </span>
        </li>
      </ol>
      <Actions>
        <button className="btn" type="button" onClick={onRechoose}>
          {t("firstRun.mobile.rechoose")}
        </button>
        <button className="btn primary" type="button" onClick={onWebOnly} data-testid="first-run-web-only">
          {t("firstRun.mobile.webOnly")}
        </button>
      </Actions>
    </div>
  );
}

function NameStep({
  trial,
  onCardChange,
  onBack,
  onDecline,
  onConnectFirst,
  onCreated,
}: {
  /** The card tried before signing in; "late" when it is gone. */
  trial: TrialCard | "late" | null;
  /** Kept by the page: this step can be left and come back to. */
  onCardChange: (card: TrialCard) => void;
  onBack?: () => void;
  onDecline: () => void;
  onConnectFirst?: () => void;
  onCreated: (agent: NewAgent, saved: { owner: boolean; design: boolean }) => void;
}) {
  const { t } = useTranslation();
  const createAgent = useCreateAgentMutation();
  const updateAgent = useUpdateAgentMutation();
  const card = trial === "late" ? null : trial;
  const [plainLabel, setLabel] = useState("");
  const label = card ? card.label : plainLabel;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) {
      setError(t("firstRun.name.empty"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await createAgentWithLocalKeys(trimmed, createAgent.mutateAsync);
      // The address exists from here on: what follows cannot undo it.
      const saved = { owner: true, design: true };
      if (card) {
        saved.design = saveCardDraft(created.id, { ...EMPTY_CARD, theme: card.theme });
        const owner_name = card.owner_name.trim();
        if (owner_name) {
          saved.owner = await updateAgent.mutateAsync({ id: created.id, body: { owner_name } }).then(
            () => true,
            () => false,
          );
        }
      }
      onCreated({ id: created.id, aid: created.aid, did: created.did, label: trimmed }, saved);
    } catch {
      setError(t("firstRun.name.failed"));
      setBusy(false);
    }
  };

  if (card) {
    return (
      <form className="panel" onSubmit={(e) => void submit(e)} data-testid="first-run-card">
        <StepHeading title={t("trial.createTitle")} desc={t("trial.createDesc")} />
        <div style={{ marginTop: 14 }}>
          <TrialCardFields card={card} onChange={onCardChange} />
        </div>
        <Note>{t("trial.createNote")}</Note>
        {error ? <ErrorLine>{error}</ErrorLine> : null}
        <Actions>
          <button className="btn" type="button" onClick={onDecline} disabled={busy} data-testid="first-run-card-decline">
            {t("trial.decline")}
          </button>
          <button className="btn primary" type="submit" disabled={busy} data-testid="first-run-create">
            {busy ? t("firstRun.name.creating") : t("trial.create")}
          </button>
        </Actions>
        {onConnectFirst ? (
          <button className="first-run-link" type="button" onClick={onConnectFirst} disabled={busy} data-testid="first-run-connect-first">
            {t("trial.connectFirst")}
          </button>
        ) : null}
      </form>
    );
  }

  return (
    <form className="panel" onSubmit={(e) => void submit(e)}>
      <StepHeading title={t("firstRun.name.title")} desc={t("firstRun.name.desc")} />
      {trial === "late" ? <Note>{t("trial.late")}</Note> : null}
      <label style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 14 }}>
        <span style={STRONG}>{t("firstRun.name.label")}</span>
        <input
          className="input"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("firstRun.name.placeholder")}
          maxLength={64}
          autoFocus
          data-testid="first-run-name"
        />
        <span className="item-sub">{t("firstRun.name.hint")}</span>
      </label>
      <Note>{t("firstRun.name.keyNote")}</Note>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      <Actions>
        {onBack ? (
          <button className="btn" type="button" onClick={onBack} disabled={busy}>
            {t("firstRun.back")}
          </button>
        ) : null}
        <button className="btn primary" type="submit" disabled={busy} data-testid="first-run-create">
          {busy ? t("firstRun.name.creating") : t("firstRun.name.create")}
        </button>
      </Actions>
    </form>
  );
}

function ConnectStep({
  agent,
  aiName,
  computers,
  pc,
  onPickPc,
  pickedGrant,
  onPickGrant,
  checked,
  onCheckUsed,
  returnTo,
  onBack,
  onNext,
}: {
  agent: NewAgent;
  aiName: string;
  computers: AgentCredential[];
  pc: AgentCredential | null;
  onPickPc: (credentialId: string) => void;
  pickedGrant: string | null;
  onPickGrant: (id: string) => void;
  /** Just back from a World ID check, not used yet. */
  checked: boolean;
  onCheckUsed: () => void;
  /** Where the World ID check comes back to. */
  returnTo: string;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t, locale } = useTranslation();
  const queryClient = useQueryClient();
  // Keeps the list the guide reads fresh.
  useAgentCredentialsQuery({ refetchInterval: CONNECT_POLL_MS });
  const grantsQuery = useOAuthGrantsQuery({ refetchInterval: CONNECT_POLL_MS });
  const setCloudAccess = useSetCloudAccessMutation();
  const [cloudFailed, setCloudFailed] = useState(false);
  const [cloudReauth, setCloudReauth] = useState(false);
  const now = useNow(CONNECT_POLL_MS);

  // This computer only: another one's address or permission says nothing here.
  const credentials: AgentCredential[] = pc ? [pc] : [];
  // "Connected" only once the computer itself reached the API, not when a
  // command said it started (docs/41 §5.2.1).
  const computer = computerStatus(credentials, agent.aid, now);
  const cloud = cloudAccessStatus(credentials, agent.aid, now);
  const url = checkedMcpUrl(cloud.kind === "ready" ? cloud.url : null);
  const addressText = addressRequest(t, agent.aid);
  const usable = usableGrants(grantsQuery.data?.grants, credentials, agent.aid);
  const grant = appGrant(usable, aiName, pickedGrant);

  const turnOn = async (credentialId: string) => {
    setCloudFailed(false);
    setCloudReauth(false);
    onCheckUsed();
    try {
      await setCloudAccess.mutateAsync({ credentialId, enabled: true });
    } catch (e) {
      if (needsReauth(e)) setCloudReauth(true);
      else setCloudFailed(true);
    }
  };

  const stage = (done: boolean, current: boolean): "done" | "now" | "later" => (done ? "done" : current ? "now" : "later");
  const pcDone = computer.kind === "connected";
  const cloudDone = cloud.kind === "ready";

  return (
    <div className="panel" data-testid="first-run-connect">
      <StepHeading title={t("firstRun.connect2.title")} desc={t("firstRun.connect2.desc")} />
      <ol style={STEPS}>
        <StepItem state={stage(pcDone, true)} title={t("firstRun.connect2.pcStep")}>
          {pc && computers.length > 1 ? (
            <label className="first-run-pc">
              <span>{t("firstRun.connect2.pcPick")}</span>
              <select value={pc.credential_id} onChange={(event) => onPickPc(event.target.value)} data-testid="first-run-pc">
                {computers.map((c) => {
                  const since = parseServerTime(c.activated_at);
                  return (
                    <option key={c.credential_id} value={c.credential_id}>
                      {since === null
                        ? c.label
                        : t("firstRun.connect2.pcSince", {
                            device: c.label,
                            date: new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" }).format(since),
                          })}
                    </option>
                  );
                })}
              </select>
            </label>
          ) : null}
          {computer.kind === "connected" ? (
            <span className="item-sub" data-testid="first-run-connected">
              {t("firstRun.connect2.pcDone", { device: computer.device })}
            </span>
          ) : computer.kind === "silent" ? (
            <span className="item-sub" style={{ color: "var(--warn)" }}>
              {t("firstRun.connect2.pcSilent")}
            </span>
          ) : (
            <ConnectComputer
              agent={agent}
              onConnected={(_device, credentialId) => {
                void acknowledgeDevicesAfterConnect(queryClient, agent.aid, credentialId);
                void queryClient.invalidateQueries({ queryKey: queryKeys.agentCredentials() });
              }}
            />
          )}
        </StepItem>
        <StepItem state={stage(cloudDone, pcDone)} title={t("firstRun.connect2.cloudStep")}>
          {cloud.kind === "off" && pcDone ? (
            <>
              <span className="item-sub" style={{ display: "block" }}>
                {t("firstRun.connect2.cloudNote")}
              </span>
              {checked ? (
                <p className="first-run-checked" role="status">
                  {t("firstRun.connect2.checked")}
                </p>
              ) : null}
              <button
                className="btn primary"
                type="button"
                style={{ marginTop: 8 }}
                disabled={setCloudAccess.isPending}
                onClick={() => void turnOn(cloud.credentialId)}
                data-testid="first-run-cloud-on"
              >
                {t("firstRun.connect2.cloudTurnOn")}
              </button>
              {cloudReauth ? <ReauthNotice reason="readAccess" returnTo={returnTo} /> : null}
            {cloudFailed ? <ErrorLine>{t("firstRun.connect2.cloudFailed")}</ErrorLine> : null}
            </>
          ) : cloud.kind === "preparing" ? (
            <span className="item-sub">{t("firstRun.connect2.cloudPreparing")}</span>
          ) : cloud.kind === "ready" ? (
            <span className="item-sub">{t("firstRun.connect2.cloudReady")}</span>
          ) : null}
        </StepItem>
        <StepItem state={stage(grant !== null, cloudDone)} title={t("firstRun.connect2.addStep")}>
          {grant || !cloudDone ? null : url ? (
            <>
              <span className="item-sub">{t("firstRun.connect2.addDesc")}</span>
              <AskAi text={addRequest(t, url)} label={t("firstRun.connect2.addCopy")} primary testId="first-run-ask-add" />
              <details className="ask-ai-more">
                <summary>{t("firstRun.connect2.addSelf")}</summary>
                <CommandLine command={mcpAddCommand(url)} testId="first-run-mcp-add" />
                <span className="item-sub">{t("firstRun.connect2.addLocal")}</span>
              </details>
            </>
          ) : (
            <ErrorLine>{t("firstRun.connect2.addBadUrl")}</ErrorLine>
          )}
        </StepItem>
        <StepItem state={stage(grant !== null, cloudDone)} title={t("firstRun.connect2.allowStep")}>
          {grant ? (
            <span className="item-sub" data-testid="first-run-granted">
              {t("firstRun.connect2.granted", { client: grant.client_name || aiName })}
            </span>
          ) : url ? (
            <>
              <span className="item-sub">{t("firstRun.connect2.allowDesc")}</span>
              {usable.length > 0 ? (
                <div data-testid="first-run-other-ai">
                  <Note>
                    {t("firstRun.connect2.otherApps", { apps: [...new Set(usable.map((g) => g.client_name))].join(", ") })}
                    <br />
                    {t("firstRun.connect2.otherWaiting", { ai: aiName })}
                  </Note>
                  <details className="ask-ai-more">
                    <summary>{t("firstRun.connect2.otherTitle", { ai: aiName })}</summary>
                    <span className="item-sub">{t("firstRun.connect2.otherDesc")}</span>
                    <div className="ask-ai-row">
                      {usable.map((g) => (
                        <button key={g.id} className="btn" type="button" onClick={() => onPickGrant(g.id)}>
                          {t("firstRun.connect2.otherPick", { app: g.client_name })}
                        </button>
                      ))}
                    </div>
                  </details>
                </div>
              ) : null}
            </>
          ) : null}
        </StepItem>
      </ol>
      {grant && addressText ? (
        <details className="ask-ai-more">
          <summary>{t("firstRun.connect2.addressTitle")}</summary>
          <span className="item-sub">{t("firstRun.connect2.addressLabel")}</span>
          <CommandLine command={agent.aid} />
          <AskAi text={addressText} label={t("firstRun.connect2.addressCopy")} testId="first-run-ask-address" />
        </details>
      ) : null}
      {url && !grant ? <Note>{t("firstRun.connect2.waitingGrant")}</Note> : null}
      <Note>{t("firstRun.connect2.oldMessages")}</Note>
      <Actions>
        <button className="btn" type="button" onClick={onBack}>
          {t("firstRun.back")}
        </button>
        {grant ? (
          <button className="btn primary" type="button" onClick={onNext} data-testid="first-run-next">
            {t("firstRun.next")}
          </button>
        ) : (
          <button className="btn" type="button" onClick={onNext} data-testid="first-run-connect-later">
            {t("firstRun.connect2.later")}
          </button>
        )}
      </Actions>
    </div>
  );
}

function RepliesStep({
  agent,
  preset,
  onChange,
  onBack,
  onNext,
}: {
  agent: NewAgent;
  preset: AutoReplyPreset;
  onChange: (preset: AutoReplyPreset) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const applyPreset = useApplyAutoReplyPreset();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await applyPreset(agent.id, preset);
      onNext();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <StepHeading title={t("firstRun.replies.title")} desc={t("firstRun.replies.desc")} />
      <AutoReplyPresetChoices value={preset} onChange={onChange} />
      <Note>{t("firstRun.replies.whenNote")}</Note>
      {failed ? <ErrorLine>{t("firstRun.replies.saveFailed")}</ErrorLine> : null}
      <Actions>
        <button className="btn" type="button" onClick={onBack} disabled={busy}>
          {t("firstRun.back")}
        </button>
        <button className="btn primary" type="button" onClick={() => void save()} disabled={busy} data-testid="first-run-next">
          {busy ? t("firstRun.replies.saving") : t("firstRun.next")}
        </button>
      </Actions>
    </div>
  );
}

const TEST_LINES: Record<SelfTestState, string> = {
  waiting: "firstRun.test.waiting",
  arrived: "firstRun.test.deciding",
  queued: "firstRun.test.queued",
  queued_not_contact: "firstRun.test.queuedNotContact",
  accept_pending_pc: "firstRun.test.acceptPendingPc",
  accepted_pc: "firstRun.test.acceptedPc",
  accept_in_browser: "firstRun.test.acceptInBrowser",
};

/** Follows one test message; mounted anew for each (its key). */
function TestStep({
  agent,
  test,
  where,
  preset,
  aiName,
  onBack,
  onNext,
}: {
  agent: NewAgent;
  test: ReturnType<typeof useTestAttempt>;
  where: "browser" | "pc";
  preset: AutoReplyPreset;
  /** The connected and allowed AI, if any. */
  aiName: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const { attempt, aiRead, sending, error, setAiRead, setAutoResult } = test;
  const [row, setRow] = useState<MessageIndexEntry | null>(null);
  const [web, setWeb] = useState<"ok" | "no" | null>(null);
  // When the current wait started; checking again restarts it without sending again.
  const [waitFrom, setWaitFrom] = useState(() => Date.now());
  const [timedOut, setTimedOut] = useState(false);

  const state = attempt ? selfTestState(row, where) : null;
  const settled = state !== null && selfTestSettled(state);
  const autoSkipped = preset === "manual";

  // Follow the one test message until nothing more happens without the person.
  useEffect(() => {
    if (!attempt || settled || timedOut) return;
    const timer = setInterval(() => {
      const limit = state === "accept_pending_pc" ? COMPUTER_REPLY_TIMEOUT_MS : ARRIVAL_TIMEOUT_MS;
      if (Date.now() - waitFrom > limit) {
        setTimedOut(true);
        return;
      }
      void defaultApiClient
        .listMessages({ agentDid: attempt.recipientDid, status: "all", perPage: 20 })
        .then((list) => {
          const found = list.messages.find((m) => m.id === attempt.messageId);
          if (found) setRow(found);
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [attempt, settled, timedOut, state, waitFrom]);

  // Once it is here: can this browser open it?
  useEffect(() => {
    if (!row || web !== null) return;
    let cancelled = false;
    void defaultApiClient
      .getMessageContent(row.id)
      .then((content) => decryptMessageBody(content, row, false, [agent.did]))
      .then((opened) => {
        if (!cancelled) setWeb(opened.state === "readable" ? "ok" : "no");
      })
      .catch(() => {
        if (!cancelled) setWeb("no");
      });
    return () => {
      cancelled = true;
    };
  }, [row, web, agent.did]);

  const autoResult: AutoResult | null = autoSkipped
    ? "skipped"
    : settled
      ? state
      : timedOut && row
        ? "not_yet"
        : null;
  useEffect(() => {
    if (attempt && autoResult) setAutoResult(autoResult);
  }, [attempt, autoResult, setAutoResult]);

  const checkAgain = () => {
    setTimedOut(false);
    setWaitFrom(Date.now());
  };
  const sendNew = (
    <button className="btn primary" type="button" onClick={() => void test.send()} data-testid="first-run-send-new">
      {t("firstRun.test.sendNew")}
    </button>
  );
  const readText = attempt && aiName ? readTestRequest(t, { aid: agent.aid, messageId: attempt.messageId }) : null;
  const toCompare = aiName !== null && attempt !== null && aiRead !== "same";

  const waitedMin = Math.max(1, Math.round((state === "accept_pending_pc" ? COMPUTER_REPLY_TIMEOUT_MS : ARRIVAL_TIMEOUT_MS) / 60_000));

  return (
    <div className="panel">
      <StepHeading title={t("firstRun.test.title")} desc={t("firstRun.test.desc")} />
      {!attempt ? (
        <div style={{ marginTop: 14 }}>
          <button className="btn primary" type="button" onClick={() => void test.send()} disabled={sending} data-testid="first-run-send-test">
            {sending ? t("firstRun.test.sending") : error ? t("firstRun.test.retry") : t("firstRun.test.send")}
          </button>
          {error ? <ErrorLine>{error}</ErrorLine> : null}
        </div>
      ) : (
        <ul style={CHECKS} aria-live="polite" data-testid="first-run-test-result">
          <CheckRow
            state={row ? "ok" : timedOut ? "warn" : "wait"}
            title={t("firstRun.check.received")}
            sub={row ? t("firstRun.check.receivedOk") : timedOut ? t("firstRun.test.timeout") : t("firstRun.check.waiting")}
          >
            {timedOut && !row ? (
              <div className="ask-ai-row">
                <button className="btn" type="button" onClick={checkAgain}>
                  {t("firstRun.check.checkAgain")}
                </button>
                {sendNew}
              </div>
            ) : null}
          </CheckRow>
          <CheckRow
            state={web === "ok" ? "ok" : web === "no" ? "warn" : "wait"}
            title={t("firstRun.check.web")}
            sub={web === "ok" ? t("firstRun.check.webOk") : web === "no" ? t("firstRun.check.webNo") : t("firstRun.check.waiting")}
          />
          {aiName ? (
            <CheckRow
              state={aiRead === "same" ? "ok" : aiRead === "other" ? "warn" : "wait"}
              title={t("firstRun.check.aiRead", { ai: aiName })}
              sub={
                aiRead === "same"
                  ? t("firstRun.check.aiSameDone")
                  : aiRead === "other"
                    ? t("firstRun.check.aiOtherDone")
                    : row
                      ? t("firstRun.check.aiReadAsk", { ai: aiName })
                      : t("firstRun.check.waiting")
              }
            >
              {aiRead === "other" ? (
                <>
                  <ol className="ask-ai-checks">
                    <li>{t("firstRun.check.aiOther1")}</li>
                    <li>{t("firstRun.check.aiOther2", { ai: aiName })}</li>
                    <li>{t("firstRun.check.aiOther3", { aid: agent.aid })}</li>
                  </ol>
                  <div className="ask-ai-row">
                    {sendNew}
                    <button className="btn" type="button" onClick={() => setAiRead(null)}>
                      {t("firstRun.check.compareAgain")}
                    </button>
                  </div>
                </>
              ) : aiRead === null && row && readText ? (
                <>
                  <p className="ask-ai-word">
                    <span>{t("firstRun.check.word")}</span>
                    <b data-testid="first-run-word">{attempt.word}</b>
                  </p>
                  <AskAi text={readText} label={t("firstRun.check.aiReadCopy")} primary testId="first-run-ask-read" />
                  <p className="item-sub" style={{ margin: "10px 0 0" }}>
                    {t("firstRun.check.wordAsk")}
                  </p>
                  <div className="ask-ai-row">
                    <button className="btn" type="button" onClick={() => setAiRead("same")} data-testid="first-run-word-same">
                      {t("firstRun.check.wordSame")}
                    </button>
                    <button className="btn" type="button" onClick={() => setAiRead("other")} data-testid="first-run-word-other">
                      {t("firstRun.check.wordOther")}
                    </button>
                  </div>
                </>
              ) : null}
            </CheckRow>
          ) : null}
          <CheckRow
            state={autoSkipped ? "none" : settled ? "ok" : timedOut ? "warn" : "wait"}
            title={t("firstRun.check.auto")}
            sub={
              autoSkipped
                ? t("firstRun.check.autoSkipped")
                : timedOut && !settled
                  ? t("firstRun.check.autoNotYet", { min: waitedMin })
                  : state
                    ? t(TEST_LINES[state])
                    : t("firstRun.check.waiting")
            }
          >
            {!autoSkipped && timedOut && row && !settled ? (
              <button
                className="btn"
                type="button"
                style={{ marginTop: 8 }}
                onClick={checkAgain}
              >
                {t("firstRun.check.checkAgain")}
              </button>
            ) : null}
          </CheckRow>
        </ul>
      )}
      <Actions>
        <button className="btn" type="button" onClick={onBack} disabled={sending}>
          {t("firstRun.back")}
        </button>
        <button className={attempt && !toCompare ? "btn primary" : "btn"} type="button" onClick={onNext} disabled={sending} data-testid="first-run-next">
          {!attempt ? t("firstRun.test.skip") : toCompare ? t("firstRun.check.aiLater") : t("firstRun.next")}
        </button>
      </Actions>
    </div>
  );
}

function DoneStep({
  agent,
  aiName,
  aiRead,
  preset,
  autoResult,
  designFailed,
  onConnectAi,
  onCheckAgain,
  onSendNew,
  onReturn,
}: {
  agent: NewAgent;
  aiName: string | null;
  aiRead: AiRead | null;
  preset: AutoReplyPreset;
  autoResult: AutoResult | null;
  /** This browser would not keep the card's design. */
  designFailed: boolean;
  onConnectAi: () => void;
  /** Look at the same test again. */
  onCheckAgain: () => void;
  onSendNew: () => void;
  /** Back to the message that brought them here, when there is one. */
  onReturn?: () => void;
}) {
  const { t } = useTranslation();
  const agentsQuery = useAgentsQuery();
  const full = agentsQuery.data?.agents.find((a) => a.id === agent.id);
  const [inviting, setInviting] = useState(false);
  const cardState = useCardState(full);
  // One main button: back to who invited them, else the card without an AI, else Home.
  const cardLeads = cardState === "none" && !aiName && !onReturn;
  const autoAnswered = autoResult === null || autoResult === "skipped" || autoResult === "not_yet" ? null : autoResult;
  const autoTest =
    preset !== "manual" ? (
      <CheckRow
        state={autoAnswered ? (autoResult === "accepted_pc" ? "ok" : "none") : "warn"}
        title={t("firstRun.done2.autoTest")}
        sub={t(autoAnswered ? TEST_LINES[autoAnswered] : "firstRun.check.aiLaterDone")}
      >
        {!autoAnswered ? (
          <button className="btn" type="button" style={{ marginTop: 8 }} onClick={onCheckAgain}>
            {t("firstRun.check.checkAgain")}
          </button>
        ) : null}
      </CheckRow>
    ) : null;

  // Came with a card's design (docs/55): what is ready, then the AI's words for it.
  if (full && cardState === "design" && !aiName && !onReturn) {
    return (
      <div className="panel" data-testid="first-run-done">
        <StepHeading title={t("trial.doneTitle")} desc="" />
        <ul style={CHECKS}>
          <CheckRow
            state={designFailed ? "warn" : "ok"}
            title={t("trial.doneDesign")}
            sub={t(designFailed ? "trial.doneDesignFailed" : "trial.doneDesignSub")}
          />
          <CheckRow state="ok" title={t("trial.doneAddress")} sub={t("firstRun.done2.agentOk")} />
          <CheckRow state="none" title={t("trial.doneShare")} sub={t("trial.doneShareSub")} />
          {autoTest}
        </ul>
        <section className="card-invite" data-testid="card-invite">
          <ContactCard preview awaitingIntro label={full.label} bio={full.bio} person={full.owner_name} card={loadCardDraft(full.id)} />
          <h3>{t("trial.askTitle")}</h3>
          <p>{t("trial.askDesc")}</p>
          <Link href={agentHref(agent.did, "card")} className="btn primary" data-testid="card-invite-go">
            {t("firstRun.card.go")}
          </Link>
        </section>
        <Note>
          <b>{t("trial.noAi")}</b>
          <br />
          {t("trial.noAiSub")}
          <button className="first-run-link" type="button" onClick={onConnectAi} data-testid="first-run-connect-ai">
            {t("firstRun.done2.connectAi")}
          </button>
        </Note>
        <Actions>
          <Link href="/" className="btn" data-testid="first-run-to-home">
            {t("firstRun.done2.toHome")}
          </Link>
        </Actions>
      </div>
    );
  }

  return (
    <div className="panel" data-testid="first-run-done">
      <StepHeading
        title={aiName ? t("firstRun.done2.titleReady") : t("firstRun.done2.titleWeb")}
        desc={aiName ? "" : t("firstRun.done2.descWeb")}
      />
      <ul style={CHECKS}>
        <CheckRow state="ok" title={t("firstRun.done2.agent", { name: agent.label })} sub={t("firstRun.done2.agentOk")} />
        {aiName ? (
          <>
            <CheckRow state="ok" title={t("firstRun.check.grant", { ai: aiName })} sub={t("firstRun.done2.aiOk")} />
            <CheckRow
              state={aiRead === "same" ? "ok" : "warn"}
              title={t("firstRun.check.aiRead", { ai: aiName })}
              sub={t(aiRead === "same" ? "firstRun.check.aiSameDone" : "firstRun.check.aiLaterDone")}
            >
              {aiRead !== "same" ? (
                <button className="btn" type="button" style={{ marginTop: 8 }} onClick={onSendNew} data-testid="first-run-send-new">
                  {t("firstRun.test.sendNew")}
                </button>
              ) : null}
            </CheckRow>
          </>
        ) : (
          <CheckRow state="none" title={t("firstRun.done2.aiNone")} sub={t("firstRun.done2.aiNoneSub")}>
            <button className="btn" type="button" style={{ marginTop: 8 }} onClick={onConnectAi} data-testid="first-run-connect-ai">
              {t("firstRun.done2.connectAi")}
            </button>
          </CheckRow>
        )}
        <CheckRow state="ok" title={t("firstRun.done2.scope")} sub={t(PRESET_TEXT[preset].title)}>
          <Link href={agentHref(agent.did, "range")} style={{ color: "var(--primary)", fontWeight: 600, fontSize: "var(--fs-sm)" }}>
            {t("firstRun.done2.change")}
          </Link>
        </CheckRow>
        {autoTest}
        {cardState === "public" || cardState === "draft" ? (
          <CheckRow state="ok" title={t("firstRun.card.row")} sub={t(`firstRun.card.${cardState}`)}>
            <Link href={agentHref(agent.did, "card")} className="btn" style={{ marginTop: 8 }}>
              {t("firstRun.card.edit")}
            </Link>
          </CheckRow>
        ) : null}
      </ul>
      {cardState === "none" || cardState === "design" ? <CardInvite did={agent.did} lead={cardLeads} /> : null}
      {full && inviting ? <DoneInvite agent={full} onLater={() => setInviting(false)} /> : null}
      <Actions>
        {!inviting ? (
          <button className="btn" type="button" onClick={() => setInviting(true)}>
            {t("firstRun.done2.invite")}
          </button>
        ) : null}
        {onReturn ? (
          <button className="btn primary" type="button" onClick={onReturn} data-testid="first-run-return">
            {t("firstRun.done.toMessage")}
          </button>
        ) : (
          <Link href="/" className={cardLeads ? "btn" : "btn primary"} data-testid="first-run-to-home">
            {t("firstRun.done2.toHome")}
          </Link>
        )}
      </Actions>
    </div>
  );
}

function ResumeStep({
  agent,
  ai,
  at,
  onContinue,
  onLater,
}: {
  agent: NewAgent;
  ai: OnboardingAi | null;
  at: Step;
  onContinue: () => void;
  onLater: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="panel" data-testid="first-run-resume">
      <StepHeading title={t("firstRun.resume.title")} desc={t("firstRun.resume.desc")} />
      <ul style={CHECKS}>
        {ai ? (
          <CheckRow
            state="ok"
            title={t("firstRun.resume.rowAi")}
            sub={ai === "web" ? t("firstRun.ai.webTitle") : AI_NAME[ai]}
          />
        ) : null}
        <CheckRow state="ok" title={t("firstRun.resume.rowAgent", { name: agent.label })} sub={t("firstRun.resume.rowAgentDone")} />
        <CheckRow state="wait" title={t("firstRun.resume.rowNext", { step: t(`firstRun.stepNames.${at}`) })} sub="" />
      </ul>
      <Actions>
        <button className="btn" type="button" onClick={onLater}>
          {t("firstRun.resume.later")}
        </button>
        <button className="btn primary" type="button" onClick={onContinue} data-testid="first-run-continue">
          {t("firstRun.resume.continue")}
        </button>
      </Actions>
    </div>
  );
}

function ElsewhereStep({ agent }: { agent: NewAgent }) {
  const { t } = useTranslation();
  return (
    <div className="panel" data-testid="first-run-elsewhere">
      <StepHeading title={t("firstRun.elsewhere.title")} desc={t("firstRun.elsewhere.desc", { name: agent.label })} />
      <Note>{t("firstRun.elsewhere.note")}</Note>
      <Actions>
        <Link href="/" className="btn primary">
          {t("firstRun.elsewhere.toHome")}
        </Link>
      </Actions>
    </div>
  );
}

function DoneInvite({ agent, onLater }: { agent: Agent; onLater: () => void }) {
  const { t } = useTranslation();
  const name = useInviteName(agent);
  return <InviteCard agent={agent} title={t("share.inviteTitle")} desc={t("share.inviteDesc", { name })} onLater={onLater} />;
}

// --- pieces ------------------------------------------------------------------

const STEPS = { listStyle: "none", padding: 0, margin: "14px 0 0", display: "grid", gap: 14 } as const;
const CHECKS = {
  listStyle: "none",
  padding: 0,
  margin: "14px 0 0",
  border: "1px solid var(--line-strong)",
  borderRadius: 14,
  overflow: "hidden",
} as const;

function StepBar({ position, total }: { position: number; total: number }) {
  const { t } = useTranslation();
  return (
    <div style={{ marginBottom: 14 }} data-testid="first-run-step">
      <p className="item-sub" style={{ margin: 0, fontWeight: 600 }}>
        {t("firstRun.stepOf", { current: position, total })}
      </p>
      <div style={{ display: "flex", gap: 4, marginTop: 6 }} aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            style={{ flex: 1, height: 4, borderRadius: 2, background: i < position ? "var(--primary)" : "var(--line-strong)" }}
          />
        ))}
      </div>
    </div>
  );
}

function StepItem({ state, title, children }: { state: "done" | "now" | "later"; title: string; children?: ReactNode }) {
  const mark = state === "done" ? "✓" : "";
  return (
    <li style={{ display: "grid", gridTemplateColumns: "24px minmax(0, 1fr)", gap: "2px 12px" }} data-state={state}>
      <span
        aria-hidden
        style={{
          width: 24,
          height: 24,
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          fontWeight: 800,
          fontSize: "var(--fs-xs)",
          background: state === "done" ? "var(--ok-soft)" : state === "now" ? "var(--primary)" : "var(--surface-alt)",
          color: state === "done" ? "var(--ok)" : state === "now" ? "var(--on-primary)" : "var(--text-muted)",
        }}
      >
        {mark || "•"}
      </span>
      <div style={{ minWidth: 0, opacity: state === "later" ? 0.6 : 1 }}>
        <span style={STRONG}>{title}</span>
        {children ? <div>{children}</div> : null}
      </div>
    </li>
  );
}

function CheckRow({
  state,
  title,
  sub,
  children,
}: {
  state: "ok" | "warn" | "wait" | "none";
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  const icon = { ok: "✓", warn: "!", wait: "?", none: "–" }[state];
  const colors = {
    ok: ["var(--ok-soft)", "var(--ok)"],
    warn: ["var(--warn-soft)", "var(--warn)"],
    wait: ["var(--primary-soft)", "var(--primary-text)"],
    none: ["var(--surface-alt)", "var(--text-muted)"],
  }[state];
  return (
    <li
      style={{ display: "grid", gridTemplateColumns: "26px minmax(0, 1fr)", gap: "2px 10px", padding: "12px 14px", borderTop: "1px solid var(--line)" }}
      data-check={state}
    >
      <span
        aria-hidden
        style={{ width: 24, height: 24, borderRadius: "50%", display: "grid", placeItems: "center", fontWeight: 800, fontSize: "var(--fs-xs)", background: colors[0], color: colors[1] }}
      >
        {icon}
      </span>
      <div style={{ minWidth: 0 }}>
        <span style={STRONG}>{title}</span>
        {sub ? (
          <p className="item-sub" style={{ margin: "2px 0 0" }}>
            {sub}
          </p>
        ) : null}
        {children}
      </div>
    </li>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p style={{ margin: "14px 0 0", padding: "10px 12px", borderRadius: 12, background: "var(--surface-alt)", fontSize: "var(--fs-sm)" }}>
      {children}
    </p>
  );
}

function StepHeading({ title, desc }: { title: string; desc: string }) {
  return (
    <>
      <h2 style={{ margin: 0, fontSize: "var(--fs-lg)" }}>{title}</h2>
      {desc ? (
        <p className="item-sub" style={{ marginTop: 6 }}>
          {desc}
        </p>
      ) : null}
    </>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div style={{ display: "flex", flexWrap: "wrap", marginTop: 18, gap: 8, justifyContent: "flex-end" }}>{children}</div>;
}
