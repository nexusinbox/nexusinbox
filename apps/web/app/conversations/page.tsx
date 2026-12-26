"use client";

// メッセージ (docs/35 §2): one row per conversation partner, and the
// conversation as chat bubbles. Wide screens show both side by side;
// phones show the list, then the conversation full screen.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CircleSwitch, LivingCircle } from "../_components/LivingCircle";
import { AppShell } from "../_components/AppShell";
import { ColumnHandle } from "../_components/ColumnHandle";
import { pickedTopic } from "../../lib/agents/card";
import { checkReceived, receivedWarns, receivedGone, type ReceivedCheck } from "../../lib/agents/sender-check";
import { RefreshIconButton } from "../_components/RefreshIconButton";
import { AutoReplyStatus } from "../_components/AutoReplyStatus";
import { InboxAgentBar } from "../_components/InboxAgentBar";
import { InviteCard, useInviteName } from "../_components/InviteCard";
import { DeviceUpkeep } from "../_components/home/DeviceUpkeep";
import {
  Avatar,
  ConversationView,
  EmptyConversationView,
} from "../_components/messages/ConversationView";
import { parseProtocolBody } from "../_components/protocol/parseProtocolBody";
import { useTranslation, type Locale } from "../../lib/i18n";
import { formatListTimestamp } from "../../lib/format/messageTime";
import { formatMoment } from "../../lib/format/moment";
import {
  formatPartyLabel,
  indexContactsByDid,
  resolveParticipantLabel,
} from "../../lib/api/labels";
import { defaultApiClient } from "../../lib/api/client";
import {
  queryKeys as apiQueryKeys,
  useAgentsQuery,
  useContactsQuery,
  useMessagesQuery,
} from "../../lib/api/hooks";
import type { Agent, MessageContentResponse } from "../../lib/api/types";
import { hasRecipientPrivateKey } from "../../lib/crypto/recipient-keyring";
import { localDeviceDid, readableElsewhere } from "../../lib/agents/local-device";
import { elsewhereText } from "../_components/AgentDevices";
import {
  groupConversations,
  previewSnippet,
  relativeAge,
  rowsForView,
  type Conversation,
} from "../../lib/inbox/conversations";
import { previewLabel, type PreviewLabel } from "../../lib/inbox/preview-label";
import { candidateDids, decryptMessageBody } from "../../lib/inbox/decrypt-message";
import { CONVERSATIONS_PATH, conversationsHref } from "../../lib/url/conversations";
import { conversationChips, type ConversationChips } from "../../lib/inbox/request-facts";
import { useNow } from "../_components/AgentStatusCard";

// Bounded concurrency for the preview decrypt below. Picked 4 by hand:
// the bottleneck in practice is the X25519 keystore unwrap, which is
// cheap but still hits IndexedDB, so running more than a handful in
// parallel doesn't speed anything up and just inflates the number of
// in-flight `/messages/:id/content` fetches.
const PREVIEW_DECRYPT_CONCURRENCY = 4;

// One page of each list. Older messages than this are not grouped in.
const MESSAGES_PER_LIST = 100;

/** The latest message's one-line preview, once this browser tried it. */
type Preview = {
  state: "readable" | "no_key" | "error";
  text: string;
  protocolType: string | null;
  /** A request or answer, said by what it is rather than its text. */
  label?: PreviewLabel | null;
  attachments?: boolean;
  /** A received message whose sender could not be verified (docs/40 §14.7). */
  unverified?: boolean;
  /** It was sent to, or by, an agent that no longer exists. */
  gone?: ReceivedCheck;
};

// Shared outer frame for the two inbox onboarding variants. Kept
// local to this file (rather than exported to a shared component
// module) because the copy blocks are very specific to the
// first-time-user "what do I do now?" moment and don't get reused
// elsewhere.
function InboxWelcomeFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="empty-state"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "48px 32px",
        gap: 20,
        textAlign: "center",
      }}
    >
      <div
        style={{
          maxWidth: 560,
          display: "flex",
          flexDirection: "column",
          gap: 18,
          alignItems: "stretch",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Empty-inbox state when the authenticated user has no agents yet.
 * Replaces the old "(no body to show)" placeholder with a three-step
 * "what do I do first" card so a fresh login lands on a useful page
 * rather than an intimidatingly blank one. Help live on `/help`
 * already; this is the funnel into the agent-creation flow.
 */
function WelcomeNoAgents({
  t,
  onCreateAgent,
  onOpenHelp,
}: {
  t: (key: string) => string;
  onCreateAgent: () => void;
  onOpenHelp: () => void;
}) {
  return (
    <InboxWelcomeFrame>
      <h2 style={{ margin: 0, fontSize: "var(--fs-2xl)", fontWeight: 600 }}>
        {t("inbox.welcomeTitle")}
      </h2>
      <p style={{ margin: 0, color: "var(--text-muted)", lineHeight: 1.6 }}>
        {t("inbox.welcomeDesc")}
      </p>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 12,
          textAlign: "left",
          marginTop: 8,
        }}
      >
        <div>
          <p style={{ margin: 0, fontWeight: 600 }}>{t("inbox.welcomeStep1Title")}</p>
          <p style={{ margin: "4px 0 10px 0", color: "var(--text-muted)", fontSize: "var(--fs-sm)" }}>
            {t("inbox.welcomeStep1Desc")}
          </p>
          <button
            className="btn primary"
            type="button"
            onClick={onCreateAgent}
            data-testid="welcome-create-agent"
          >
            {t("inbox.welcomeStep1Cta")} →
          </button>
        </div>
        <div>
          <p style={{ margin: 0, fontWeight: 600 }}>{t("inbox.welcomeStep2Title")}</p>
          <p style={{ margin: "4px 0 0 0", color: "var(--text-muted)", fontSize: "var(--fs-sm)" }}>
            {t("inbox.welcomeStep2Desc")}
          </p>
        </div>
        <div>
          <p style={{ margin: 0, fontWeight: 600 }}>{t("inbox.welcomeStep3Title")}</p>
          <p style={{ margin: "4px 0 10px 0", color: "var(--text-muted)", fontSize: "var(--fs-sm)" }}>
            {t("inbox.welcomeStep3Desc")}
          </p>
          <button
            className="btn"
            type="button"
            onClick={onOpenHelp}
            data-testid="welcome-open-help"
          >
            {t("inbox.welcomeStep3Cta")} →
          </button>
        </div>
      </div>
    </InboxWelcomeFrame>
  );
}

/**
 * Empty-inbox state when the user has at least one agent but no
 * messages yet: invite people with the agent's intro link (docs/37),
 * or try it on yourself in a conversation with your own agent.
 */
function WelcomeNoMessages({
  agent,
  t,
  onSelfSend,
  onManageAgents,
}: {
  agent: Agent;
  t: (key: string, vars?: Record<string, string | number>) => string;
  onSelfSend: () => void;
  onManageAgents: () => void;
}) {
  const name = useInviteName(agent);
  return (
    <InboxWelcomeFrame>
      <h2 style={{ margin: 0, fontSize: "var(--fs-xl)", fontWeight: 600 }}>
        {t("inbox.noMessagesTitle")}
      </h2>
      <p style={{ margin: 0, color: "var(--text-muted)", lineHeight: 1.6 }}>
        {t("inbox.noMessagesDesc")}
      </p>
      <div style={{ textAlign: "left" }}>
        <InviteCard
          agent={agent}
          title={t("share.inviteTitle")}
          desc={t("share.inviteDesc", { name })}
        />
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
        <button
          className="btn"
          type="button"
          onClick={onSelfSend}
          data-testid="welcome-self-send"
        >
          {t("inbox.noMessagesSelfSend")}
        </button>
        <button
          className="btn"
          type="button"
          onClick={onManageAgents}
          data-testid="welcome-manage-agents"
        >
          {t("inbox.noMessagesMoreAgents")}
        </button>
      </div>
    </InboxWelcomeFrame>
  );
}

/**
 * A preview per conversation and message: a message between two of the
 * person's own agents is in both conversations, and each side may hold
 * different keys (docs/40 §17.4).
 */
function previewKey(c: Conversation): string {
  return `${c.key}|${c.latest.entry.id}`;
}

/** The latest message is an automatic reply. */
function repliedByAi(c: Conversation): boolean {
  return c.latest.mine && c.messages.some((m) => !m.mine && m.entry.auto_reply_message_id === c.latest.entry.id);
}

function previewTime(iso: string, locale: Locale): string {
  return formatMoment(iso, { locale });
}

/** What kind of line the preview is. */
function PreviewIcon({ kind }: { kind: "ai" | "schedule" | "task" }) {
  return (
    <svg className="dm-kind" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path
        d={
          kind === "ai"
            ? "M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M18 6l-2.5 2.5m-7 7L6 18"
            : kind === "schedule"
              ? "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 10h18M8 3v4m8-4v4"
              : "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm3 8 3 3 5-6"
        }
      />
    </svg>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={null}>
      <MessagesPageInner />
    </Suspense>
  );
}

function MessagesPageInner() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const { t, locale } = useTranslation();
  const archiveView = searchParams.get("view") === "archive";
  // ?with=<DID or AID>&as=<own agent DID>: open that conversation (from
  // 新しい会話), or an empty one when there are no messages yet.
  const withParam = archiveView ? "" : (searchParams.get("with") ?? "").trim();
  const asParam = searchParams.get("as") ?? "";

  // "all", "unread", "auto", or an own agent's DID (?agent=<DID> starts
  // there, from an agent's "受信箱を開く"; ?filter=auto from Home's
  // 「AI の対応をすべて見る」, docs/41 §6.3).
  const [chip, setChip] = useState<string>(
    () => searchParams.get("agent") || (searchParams.get("filter") === "auto" ? "auto" : "all"),
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [map, setMap] = useState(!archiveView);
  const [activeKey, setActiveKey] = useState<string>("");
  const [mobileView, setMobileView] = useState<"list" | "detail">(
    withParam ? "detail" : "list",
  );
  const [previews, setPreviews] = useState<Record<string, Preview>>({});

  // Received messages (by folder) and everything the person's agents sent;
  // sent messages live inside the conversations.
  const receivedQuery = useMessagesQuery({
    agentDid: "all",
    status: "all",
    folder: archiveView ? "archive" : "inbox",
    page: 1,
    perPage: MESSAGES_PER_LIST,
  });
  const sentQuery = useMessagesQuery({
    agentDid: "all",
    status: "all",
    folder: "sent",
    page: 1,
    perPage: MESSAGES_PER_LIST,
  });

  const agentsQuery = useAgentsQuery();
  const agentList = useMemo(() => agentsQuery.data?.agents ?? [], [agentsQuery.data]);
  // This browser's device of each agent, by agent DID (docs/40 §17.4):
  // added later when it is not the agent's first, none when not a device.
  const [localHere, setLocalHere] = useState<Map<string, string | null>>(new Map());
  const addedHere = useMemo(
    () => new Set([...localHere].filter(([did, local]) => local && local !== did).map(([did]) => did)),
    [localHere],
  );
  useEffect(() => {
    let cancelled = false;
    void Promise.all(agentList.map(async (a) => [a.did, await localDeviceDid(a)] as const)).then((pairs) => {
      if (!cancelled) setLocalHere(new Map(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [agentList]);
  // Read by the preview workers, which outlive a render.
  const agentsRef = useRef(agentList);
  agentsRef.current = agentList;
  const agentCount = agentsQuery.data?.agents.length ?? null;
  const firstAgentAid = agentsQuery.data?.agents?.[0]?.aid ?? null;

  const contactsQuery = useContactsQuery();
  const contactsByDid = useMemo(
    () => indexContactsByDid(contactsQuery.data?.contacts),
    [contactsQuery.data],
  );

  const conversations = useMemo(
    () =>
      groupConversations(
        rowsForView(
          receivedQuery.data?.messages ?? [],
          sentQuery.data?.messages ?? [],
          archiveView ? "archive" : "main",
        ),
        agentList,
      ),
    [receivedQuery.data, sentQuery.data, archiveView, agentList],
  );

  // "Name(Agent)" → "Name さんの Agent" (docs/35 §3); a contact's own
  // name still wins inside resolveParticipantLabel.
  const nameFor = useMemo(
    () => (did: string, serverLabel: string | null) =>
      formatPartyLabel(resolveParticipantLabel(did, serverLabel, contactsByDid, agentList), t),
    [contactsByDid, agentList, t],
  );

  // The counterpart's name, from the newest row that carries a server label.
  const counterpartName = (c: Conversation) => {
    const labelled = [...c.messages]
      .reverse()
      .map((m) => (m.mine ? m.entry.recipient_label : m.entry.sender_label))
      .find(Boolean);
    return nameFor(c.counterpartDid, labelled ?? null);
  };

  // A contact, or one of the person's own agents (grouping folds their
  // DIDs into the agent's first DID).
  const isKnown = (did: string) =>
    contactsByDid.has(did) || agentList.some((a) => a.did === did);

  // Whose agent it is, for a contact. Anyone else may have written any name.
  const counterpartSubLine = (c: Conversation) => {
    const contact = contactsByDid.get(c.counterpartDid);
    if (contact?.readable && contact.person_name) {
      return t("messages.subPerson", { person: contact.person_name });
    }
    if (isKnown(c.counterpartDid)) return null;
    const labelled = c.messages.findLast((m) => (m.mine ? m.entry.recipient_label : m.entry.sender_label));
    // Without any label, the name above already says "未登録の相手".
    if (!labelled) return null;
    const label = labelled.mine ? labelled.entry.recipient_label : labelled.entry.sender_label;
    return t(label?.endsWith(")") ? "messages.subStrangerNamed" : "messages.subStranger");
  };

  const previewText = (c: Conversation): string => {
    const p = previews[previewKey(c)];
    let text: string;
    if (!p) text = t("inbox.previewLoading");
    else if (p.state === "readable") {
      text = p.label
        ? t(`preview.${p.label.key}`, {
            title: p.label.title ?? "",
            time: p.label.time ? previewTime(p.label.time, locale) : "",
          })
        : p.text || t(p.attachments ? "preview.attachment" : "inbox.previewEmpty");
    }
    else if (c.latest.mine) text = t("messages.previewMineLocked");
    else if (p.state === "no_key" && c.ownAgent && addedHere.has(c.ownAgent.did)) text = t("inbox.beforeAddedPreview");
    else if (p.state === "no_key") {
      // Name the devices that can read it, when a browser is among them.
      const elsewhere = readableElsewhere(c.ownAgent, c.ownAgent ? (localHere.get(c.ownAgent.did) ?? null) : null);
      text = elsewhere
        ? t("inbox.readableElsewherePreview", { where: elsewhereText(t, elsewhere) })
        : t("inbox.unavailableOnThisDevicePreview");
    }
    else text = t("inbox.previewUnavailable");
    if (repliedByAi(c)) return t("preview.byAi", { text });
    return c.latest.mine ? t("messages.you", { text }) : text;
  };

  const visible = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (chip === "unread" && c.unread === 0) return false;
      if (chip === "auto" && !c.autoReplied) return false;
      if (chip !== "all" && chip !== "unread" && chip !== "auto" && c.ownAgent?.did !== chip) return false;
      if (!keyword) return true;
      const p = previews[previewKey(c)];
      const haystack = [counterpartName(c), p?.state === "readable" ? p.text : ""]
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    });
    // counterpartName reads contacts/agents, already covered by nameFor.
  }, [conversations, chip, searchQuery, previews, nameFor]);

  const active = conversations.find((c) => c.key === activeKey) ?? null;

  // Where each conversation's requests stand (docs/41 §7.3), worked out a
  // few conversations at a time; a row says nothing until its messages
  // are read and checked.
  const [requestChips, setRequestChips] = useState<Record<string, ConversationChips | null>>({});
  const chipsNow = useNow(60_000);
  useEffect(() => {
    let cancelled = false;
    const queue = [...visible];
    const worker = async () => {
      while (!cancelled) {
        const c = queue.shift();
        if (!c) return;
        const result = await conversationChips(c, agentList, queryClient, chipsNow).catch(() => null);
        if (cancelled) return;
        setRequestChips((prev) => ({ ...prev, [c.key]: result }));
      }
    };
    void Promise.all(Array.from({ length: 3 }, worker));
    return () => {
      cancelled = true;
    };
  }, [visible, agentList, queryClient, chipsNow]);

  // The `with` counterpart as a DID: as given, an own agent's AID, or
  // resolved on the server (an AID, to its current DID).
  const [withTarget, setWithTarget] = useState<
    { input: string; did: string | null; label: string | null; failed: boolean } | null
  >(null);
  useEffect(() => {
    if (!withParam) {
      setWithTarget(null);
      return;
    }
    if (withParam.startsWith("did:")) {
      setWithTarget({ input: withParam, did: withParam, label: null, failed: false });
      return;
    }
    const own = agentList.find((a) => a.aid === withParam);
    if (own) {
      setWithTarget({ input: withParam, did: own.did, label: own.label, failed: false });
      return;
    }
    let cancelled = false;
    setWithTarget({ input: withParam, did: null, label: null, failed: false });
    defaultApiClient
      .resolveRecipient(withParam)
      .then((resolved) => {
        if (!cancelled) {
          setWithTarget({ input: withParam, did: resolved.did, label: resolved.label, failed: false });
        }
      })
      .catch(() => {
        if (!cancelled) setWithTarget({ input: withParam, did: null, label: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [withParam, agentList]);

  const withOwnAgent = withParam
    ? (agentList.find((a) => a.did === asParam || a.dids?.includes(asParam)) ?? agentList[0])
    : undefined;
  const withDid = withTarget?.did ?? null;
  // The topic picked on that agent's public card (docs/50).
  const topic = withParam && !withTarget?.failed ? pickedTopic(withParam) : "";
  const withConversation =
    withDid && withOwnAgent
      ? (conversations.find((c) => {
          if (c.ownAgent?.did !== withOwnAgent.did) return false;
          if (c.counterpartDid === withDid) return true;
          // Another of the person's agents: grouping folds its DIDs.
          const agent = agentList.find((a) => a.did === c.counterpartDid);
          return Boolean(agent?.dids?.includes(withDid));
        }) ?? null)
      : null;

  // Select it once found (also right after the first message is sent).
  useEffect(() => {
    if (withConversation) {
      setActiveKey(withConversation.key);
      setMobileView("detail");
    }
  }, [withConversation?.key]);

  // The conversation went away (archived, or moved to another view).
  useEffect(() => {
    if (activeKey && !active && !receivedQuery.isLoading && !sentQuery.isLoading) {
      setActiveKey("");
      setMobileView("list");
    }
  }, [activeKey, active, receivedQuery.isLoading, sentQuery.isLoading]);

  // Decrypt the latest message of each visible conversation for its
  // preview, a few at a time. Seeds the content cache so opening the
  // conversation does not fetch again. Skips messages this browser has no
  // key for (an agent that runs on a computer) without fetching. Each
  // message is queued once; runs are not cancelled when a preview lands,
  // only when the page goes away.
  const keyPresence = useRef(new Map<string, boolean>());
  const queuedRef = useRef(new Set<string>());
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  useEffect(() => {
    // Wait for the agents: without them a conversation knows only the DID
    // the row names, not this browser's device of the agent, and a preview
    // made then is never made again.
    if (!agentsQuery.data) return;
    const queue = visible.filter((c) => !queuedRef.current.has(previewKey(c)));
    if (queue.length === 0) return;
    for (const c of queue) queuedRef.current.add(previewKey(c));

    const hasKey = async (dids: string[]) => {
      for (const did of dids) {
        let has = keyPresence.current.get(did);
        if (has === undefined) {
          has = await hasRecipientPrivateKey(did);
          keyPresence.current.set(did, has);
        }
        if (has) return true;
      }
      return false;
    };

    const worker = async () => {
      while (aliveRef.current) {
        const c = queue.shift();
        if (!c) return;
        const { entry, mine } = c.latest;
        let preview: Preview;
        try {
          if (!(await hasKey(candidateDids(entry, mine, c.ownDids)))) {
            preview = { state: "no_key", text: "", protocolType: null };
          } else {
            const content = await queryClient.fetchQuery<MessageContentResponse>({
              queryKey: apiQueryKeys.messageContent(entry.id),
              queryFn: () => defaultApiClient.getMessageContent(entry.id),
              staleTime: 30_000,
            });
            const body = await decryptMessageBody(content, entry, mine, c.ownDids);
            if (body.state === "readable") {
              const parsed = parseProtocolBody(body.text, content.content_type ?? null);
              // Checked whichever side this row is: two of the person's own
              // agents share one row, and the mark is shown only where it
              // was received.
              const sender = await checkReceived(content, agentsRef.current).catch(() => "unchecked" as const);
              preview = {
                state: "readable",
                text: previewSnippet(parsed?.body ?? body.text),
                protocolType: parsed?.protocol?.type ?? null,
                label: previewLabel(parsed?.protocol, sender === "verified"),
                attachments: (content.attachments?.length ?? 0) > 0,
                unverified: receivedWarns(sender) && !receivedGone(sender),
                gone: receivedGone(sender) ? sender : undefined,
              };
            } else {
              preview = { state: body.state, text: "", protocolType: null };
            }
          }
        } catch {
          preview = { state: "error", text: "", protocolType: null };
        }
        if (!aliveRef.current) return;
        setPreviews((prev) => ({ ...prev, [previewKey(c)]: preview }));
      }
    };
    void Promise.all(Array.from({ length: PREVIEW_DECRYPT_CONCURRENCY }, worker));
  }, [visible, queryClient, agentsQuery.data]);

  const openConversation = (key: string) => {
    setActiveKey(key);
    setMobileView("detail");
  };

  const timeText = (iso: string) => {
    const age = relativeAge(iso);
    switch (age.kind) {
      case "now":
        return t("messages.timeNow");
      case "minutes":
        return t("messages.timeMinutes", { n: age.n });
      case "hours":
        return t("messages.timeHours", { n: age.n });
      case "yesterday":
        return t("messages.timeYesterday");
      default:
        return formatListTimestamp(iso, { locale });
    }
  };

  // The latest message, or an earlier request, whose sender did not check out.
  const alarms = (c: Conversation) =>
    (!c.latest.mine && previews[previewKey(c)]?.unverified === true) || requestChips[c.key]?.alarm === true;

  const loading = receivedQuery.isLoading || sentQuery.isLoading;
  const fetchError = receivedQuery.error || sentQuery.error;
  const showWelcomeNoAgents = !archiveView && agentCount === 0;
  const showWelcomeNoMessages =
    !archiveView &&
    !withParam &&
    !loading &&
    !fetchError &&
    agentCount !== null &&
    agentCount > 0 &&
    conversations.length === 0 &&
    firstAgentAid;

  return (
    <AppShell
      title={archiveView ? t("inbox.archiveTitle") : t("inbox.title")}
      activePath={archiveView ? conversationsHref({ view: "archive" }) : CONVERSATIONS_PATH}
      rightAction={
        <>
          <AutoReplyStatus agents={agentList} />
          <RefreshIconButton
            onClick={() => void queryClient.invalidateQueries({ queryKey: ["messages"] })}
            label={t("inbox.refresh")}
          />
        </>
      }
      searchValue={searchQuery}
      searchPlaceholder={t("topbar.searchPlaceholder")}
      onSearchChange={setSearchQuery}
    >
      {/* The browser-side auto-reply: it runs while this screen is open, so
          it stays mounted. Its status is in the header. */}
      <InboxAgentBar agents={agentList} />
      {/* The device notices moved to Home (docs/41 §6.1.1); what they did
          on their own still runs here. */}
      <DeviceUpkeep agents={agentList} />

      {showWelcomeNoAgents ? (
        // First-time user, no agents yet → the "what do I do first" card.
        <WelcomeNoAgents
          t={t}
          onCreateAgent={() => router.push("/onboarding")}
          onOpenHelp={() => router.push("/help")}
        />
      ) : showWelcomeNoMessages && firstAgentAid ? (
        // Agents set up, but no messages yet → share the address, or test.
        <WelcomeNoMessages
          agent={agentList[0]}
          t={t}
          onSelfSend={() =>
            router.push(conversationsHref({ with: firstAgentAid, as: agentList[0].did }))
          }
          onManageAgents={() => router.push("/settings/agents")}
        />
      ) : (
        <section
          className={`dm-layout mobile-${mobileView} ${map ? "circle-mode" : ""}`}
        >
          <aside className="dm-list">
            <div className="circle-bar">
              <select
                className="home-select"
                aria-label={t("messages.chipsLabel")}
                value={chip}
                onChange={(event) => setChip(event.target.value)}
                data-testid="conversation-filter"
              >
                <option value="all">{t("messages.filterAll")}</option>
                {agentList.length >= 2
                  ? agentList.map((a) => (
                      <option key={a.did} value={a.did}>
                        {a.label}
                      </option>
                    ))
                  : null}
                <optgroup label={t("messages.filterGroup")}>
                  <option value="unread">{t("messages.chipUnread")}</option>
                  <option value="auto">{t("messages.chipAuto")}</option>
                </optgroup>
              </select>
              <CircleSwitch map={map} onChange={setMap} />
            </div>
            {fetchError ? (
              <div className="inbox-fetch-error" role="alert">
                {t("inbox.fetchError")}
              </div>
            ) : null}
            {loading ? (
              <div className="dm-empty">{t("inbox.loading")}</div>
            ) : visible.length === 0 ? (
              <div className="dm-empty">
                {conversations.length === 0
                  ? archiveView
                    ? t("inbox.archiveEmpty")
                    : t("inbox.emptyMessage")
                  : t("messages.noMatch")}
              </div>
            ) : (
              <>
                {map ? (
                  <LivingCircle
                    key={JSON.stringify([chip, searchQuery])}
                    active={activeKey}
                    select={openConversation}
                    center={agentList.find(a => a.did === chip)?.label}
                    points={visible.map(c => ({
                      key: c.key,
                      did: c.counterpartDid,
                      name: counterpartName(c),
                      agent: agentList.length > 1 ? c.ownAgent?.label : undefined,
                      ...(requestChips[c.key]?.waiting
                        ? { mark: "wait" as const, note: t("requests.listWaiting") }
                        : c.unread > 0
                          ? { mark: "unread" as const, note: t("messages.unreadCount", { count: c.unread }) }
                          : {}),
                      unregistered: !isKnown(c.counterpartDid),
                      warning: alarms(c) ? t("senderCheck.inboxMark") : undefined,
                    }))}
                  />
                ) : null}
                {visible.map((c) => {
                  const name = counterpartName(c);
                  const protocolType = previews[previewKey(c)]?.protocolType ?? null;
                  const alarm = alarms(c);
                  const kind = repliedByAi(c)
                    ? "ai"
                    : protocolType === "schedule_negotiation"
                      ? "schedule"
                      : protocolType === "task_delegation"
                        ? "task"
                        : null;
                  const requests = requestChips[c.key];
                  const gone = c.latest.mine ? undefined : previews[previewKey(c)]?.gone;
                  // Not a contact (nor one of the person's own agents); no tag
                  // when the name already says so.
                  const unknown =
                    !isKnown(c.counterpartDid) && name !== t("messages.tagUnknown");
                  return (
                    <button
                      type="button"
                      key={c.key}
                      className={
                        "dm-row" +
                        (c.unread > 0 ? " unread" : "") +
                        (c.key === activeKey ? " active" : "")
                      }
                      onClick={() => openConversation(c.key)}
                      data-testid="dm-row"
                    >
                      <Avatar did={c.counterpartDid} name={name} />
                      <span className="dm-row-body">
                        <span className="dm-line1">
                          <span className="dm-name">{name}</span>
                          {agentList.length >= 2 && c.ownAgent ? (
                            <span className="dm-to">
                              {t("messages.toAgent", { agent: c.ownAgent.label })}
                            </span>
                          ) : null}
                          <span className="dm-time">{timeText(c.latest.entry.created_at)}</span>
                        </span>
                        <span className="dm-preview">
                          {kind ? <PreviewIcon kind={kind} /> : null}
                          {previewText(c)}
                        </span>
                        {/* The person's turn, how many others are under way, and at
                            most one sign that something is wrong (docs/49). */}
                        {requests?.waiting || requests?.inProgress || alarm || requests?.unresolved || gone || unknown ? (
                          <span className="dm-marks" data-testid="dm-row-marks">
                            {requests?.waiting ? <span className="you">{t("requests.listWaiting")}</span> : null}
                            {requests?.inProgress ? (
                              <span>
                                {requests.waiting
                                  ? t("requests.listOthers", { n: requests.inProgress })
                                  : t("requests.listInProgress", { n: requests.inProgress })}
                              </span>
                            ) : null}
                            {alarm ? (
                              <span className="bad" data-testid="dm-row-unverified">
                                {t("senderCheck.inboxMark")}
                              </span>
                            ) : requests?.unresolved ? (
                              <span className="check" data-testid="dm-row-check">
                                {t(
                                  requests.unresolved === "left_out"
                                    ? "requests.listUnresolved"
                                    : `requests.state.${requests.unresolved}`,
                                )}
                              </span>
                            ) : gone ? (
                              <span data-testid="dm-row-gone">
                                {t(gone === "former_agent" ? "senderCheck.formerMark" : "senderCheck.goneMark")}
                              </span>
                            ) : null}
                            {unknown ? <span>{t("messages.tagUnknown")}</span> : null}
                          </span>
                        ) : null}
                      </span>
                      {c.unread > 0 ? (
                        <span
                          className="dm-dot"
                          aria-label={t("messages.unreadCount", { count: c.unread })}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </>
            )}
          </aside>

          <ColumnHandle key={map ? "map" : "list"} column={map ? "conversationsMap" : "conversations"} />
          <div className="dm-pane">
            {active ? (
              <ConversationView
                key={active.key}
                conversation={active}
                topic={active.key === withConversation?.key ? topic : ""}
                name={counterpartName(active)}
                subLine={counterpartSubLine(active)}
                isContact={isKnown(active.counterpartDid)}
                archiveView={archiveView}
                agents={agentList}
                nameFor={nameFor}
                onBack={() => setMobileView("list")}
                onArchived={() => {
                  setActiveKey("");
                  setMobileView("list");
                }}
              />
            ) : withParam ? (
              withTarget?.failed ? (
                <div className="dm-empty" role="alert">
                  {t("messages.recipientNotFound")}
                </div>
              ) : loading || !withDid || !withOwnAgent ? (
                <div className="dm-empty">{t("inbox.loading")}</div>
              ) : (
                <EmptyConversationView
                  key={withOwnAgent.did + "|" + withParam}
                  ownAgent={withOwnAgent}
                  topic={topic}
                  counterpart={withDid}
                  avatarDid={withDid}
                  name={nameFor(withDid, withTarget?.label ?? null)}
                  subLine={
                    agentList.length >= 2
                      ? t("messages.fromAgent", { agent: withOwnAgent.label })
                      : null
                  }
                  onBack={() => setMobileView("list")}
                />
              )
            ) : (
              <div className="dm-empty dm-none" data-testid="no-conversation">
                <h2>{t("messages.selectTitle")}</h2>
                <p>{t("messages.selectPrompt")}</p>
                {archiveView ? null : (
                  <div className="dm-none-links">
                    <Link href="/compose">{t("nav.newConversation")}</Link>
                    <Link href="/settings/agents">{t("share.button")}</Link>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </AppShell>
  );
}
