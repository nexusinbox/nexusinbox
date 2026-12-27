"use client";

// The agent's card on its page (docs/50): what people see, the person's AI
// writing it, the fields to check, and sharing. Names and one-line text are
// saved to the account; everything else is stored only once it is public.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  CARD_THEMES,
  EMPTY_CARD,
  INTRO_MAX,
  fromForm,
  isBlank,
  loadCardDraft,
  readAiAnswer,
  saveCardDraft,
  toForm,
  tooLong,
  type AgentCard,
  type CardField,
  type CardForm,
} from "../../lib/agents/card";
import { conversationName } from "../../lib/agents/share";
import { useUpdateAgentMutation } from "../../lib/api/hooks";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { AgentSharePanel } from "./AgentSharePanel";
import { ContactCard } from "./ContactCard";
import { PublishCardDialog } from "./PublishCardDialog";

const BIO_MAX = 160;
const OWNER_NAME_MAX = 40;

type Edit = CardForm & { label: string; owner_name: string; bio: string };

export function AgentCardEditor({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const updateAgent = useUpdateAgentMutation();
  const shared = agent.share_enabled === true;
  const [draft, setDraft] = useState<AgentCard | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [pasted, setPasted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Closing the card moves it back here, so look again when that changes.
  useEffect(() => setDraft(loadCardDraft(agent.id)), [agent.id, shared]);
  // Asked for by a link (?open=card): to the AI's part, or on with a card that has one.
  const [asked, setAsked] = useState(false);
  const askRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("open") === "card" && params.get("agent") === agent.did) setAsked(true);
  }, [agent.did]);

  const saved = shared ? (agent.card ?? null) : draft;
  const start = (): Edit => ({
    ...toForm(saved ?? draft ?? EMPTY_CARD, t("idCard.separator")),
    label: agent.label,
    owner_name: agent.owner_name ?? "",
    bio: agent.bio ?? "",
  });
  const begun = Boolean((shared ? agent.card : draft)?.intro);
  const arrived = useRef(false);
  useEffect(() => {
    // Once, on arriving: saving later must not open the form again.
    if (!asked || arrived.current) return;
    arrived.current = true;
    if (begun) setEdit(start());
    else askRef.current?.scrollIntoView({ block: "center" });
  }, [asked, begun]);
  const textsOf = (now: Edit) => ({ label: now.label.trim(), owner_name: now.owner_name.trim(), bio: now.bio.trim() });
  const card = edit ? fromForm(edit) : saved;
  const over = edit ? tooLong(fromForm(edit)) : [];
  const set = (change: Partial<Edit>) => setEdit((now) => (now ? { ...now, ...change } : now));

  const takeAnswer = (answer: string) => {
    const found = readAiAnswer(answer);
    if (Object.keys(found).length === 0) return;
    setNote(null);
    setSharing(false);
    setPasted(true);
    setEdit((now) => ({ ...(now ?? start()), ...found }));
  };

  const close = () => {
    setConfirming(false);
    setEdit(null);
    setPasted(false);
  };

  const named = () => {
    if (edit?.label.trim()) return true;
    setNote({ tone: "error", text: t("agents.bannerNameEmpty") });
    return false;
  };

  /** Publishes, or updates the public card, after the person has checked it. */
  const save = async () => {
    if (!edit || !named()) return;
    setNote(null);
    // Only the design changed: nothing new to check.
    const before = start();
    if (shared && JSON.stringify({ ...edit, theme: "" }) === JSON.stringify({ ...before, theme: "" })) {
      if (edit.theme === before.theme) return close();
      try {
        await updateAgent.mutateAsync({ id: agent.id, body: { share_enabled: true, card: fromForm(edit) } });
        close();
        setNote({ tone: "ok", text: t("agents.bannerProfileUpdated") });
      } catch {
        setNote({ tone: "error", text: t("agents.bannerProfileFailed") });
      }
      return;
    }
    setConfirming(true);
  };

  /** Without publishing: the rest of the card stays in this browser. */
  const saveHere = async () => {
    if (!edit || !named()) return;
    const next = fromForm(edit);
    const body = textsOf(edit);
    setNote(null);
    try {
      if (body.label !== agent.label || body.owner_name !== (agent.owner_name ?? "") || body.bio !== (agent.bio ?? "")) {
        await updateAgent.mutateAsync({ id: agent.id, body });
      }
      const blank = isBlank(next) && next.theme === EMPTY_CARD.theme;
      const kept = saveCardDraft(agent.id, blank ? null : next);
      setDraft(blank ? null : next);
      close();
      setNote(kept || blank ? { tone: "ok", text: t("idCard.savedHere") } : { tone: "error", text: t("idCard.notKept") });
    } catch {
      setNote({ tone: "error", text: t("agents.bannerProfileFailed") });
    }
  };

  return (
    <div className="ap-card">
      {/* While editing, the card shows what is being typed. */}
      <ContactCard
        preview
        label={edit ? edit.label || agent.label : agent.label}
        bio={edit ? edit.bio : agent.bio}
        person={edit ? edit.owner_name.trim() : agent.owner_name}
        card={card}
      />
      {!edit && !shared && draft ? <p className="ap-hint">{t("idCard.draftNote")}</p> : null}

      {edit || !saved?.intro ? (
        <div ref={askRef} className={asked && !edit ? "ic-asked" : undefined}>
          <AskYourAi onAnswer={takeAnswer} />
        </div>
      ) : null}
      <p className={"sh-note" + (note?.tone === "error" ? " error" : "")} role="status" aria-live="polite">
        {note?.text ?? (pasted && edit ? t("idCard.filled") : "")}
      </p>

      {edit ? (
        <form
          className="ap-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h4 className="ic-group">{t("idCard.groupNames")}</h4>
          <Field label={t("idCard.agentNameLabel")} help={t("idCard.agentNameHelp")}>
            {(props) => (
              <input {...props} value={edit.label} onChange={(event) => set({ label: event.target.value })} placeholder={t("agents.namePlaceholder")} />
            )}
          </Field>
          <Field label={t("idCard.ownerNameLabel")} help={t("idCard.ownerNameHelp")}>
            {(props) => (
              <input {...props} value={edit.owner_name} maxLength={OWNER_NAME_MAX} onChange={(event) => set({ owner_name: event.target.value })} placeholder={t("idCard.ownerNameHint")} />
            )}
          </Field>
          <p className="ic-sees" data-testid="agent-seen-as">
            <span>{t("idCard.seenAs")}</span>
            <b dir="auto">{conversationName(t, edit.label.trim() || agent.label, edit.owner_name)}</b>
          </p>

          <fieldset className="ic-themes">
            <legend>{t("idCard.design")}</legend>
            {CARD_THEMES.map((theme) => (
              <label key={theme}>
                <input
                  type="radio"
                  name="card-theme"
                  checked={edit.theme === theme}
                  onChange={() => set({ theme })}
                />
                <span className={`ic-swatch ${theme}`} aria-hidden="true" />
                <span>
                  {t(`idCard.theme.${theme}`)}
                  <small>{t(`idCard.themeDesc.${theme}`)}</small>
                </span>
              </label>
            ))}
          </fieldset>

          <h4 className="ic-group">{t("idCard.groupYou")}</h4>
          <Field label={t("idCard.intro")} over={over.includes("intro")} count={`${Array.from(edit.intro.trim()).length}/${INTRO_MAX}`}>
            {(props) => (
              <textarea
                {...props}
                rows={4}
                value={edit.intro}
                // Written from nothing by hand: not the AI's words.
                onChange={(event) => set({ intro: event.target.value, intro_by_ai: edit.intro_by_ai && event.target.value.trim() !== "" })}
              />
            )}
          </Field>
          {edit.intro.trim() ? (
            <label className="ic-check">
              <input type="checkbox" checked={edit.intro_by_ai} onChange={(event) => set({ intro_by_ai: event.target.checked })} />
              {t("idCard.byAiCheck")}
            </label>
          ) : null}
          {(["interests", "topics", "region"] as const).map((field) => (
            <CardTextField key={field} field={field} edit={edit} over={over} onChange={set} />
          ))}

          <h4 className="ic-group">{t("idCard.groupAi")}</h4>
          {(["personality", "languages"] as const).map((field) => (
            <CardTextField key={field} field={field} edit={edit} over={over} onChange={set} />
          ))}
          <Field label={t("agents.bioLabel")} count={`${edit.bio.length}/${BIO_MAX}`}>
            {(props) => (
              <textarea
                {...props}
                rows={2}
                value={edit.bio}
                maxLength={BIO_MAX}
                onChange={(event) => set({ bio: event.target.value })}
                placeholder={t("agents.bioPlaceholder")}
              />
            )}
          </Field>

          <p className="ic-public">{t(shared ? "idCard.publicNow" : "idCard.publicAfter")}</p>
          <div className="dm-btns">
            <button className="dm-btn accent" type="submit" disabled={updateAgent.isPending || over.length > 0}>
              {t(shared ? "agents.save" : "idCard.publish")}
            </button>
            {shared ? null : (
              <button
                className="dm-btn"
                type="button"
                disabled={updateAgent.isPending || over.length > 0}
                onClick={() => void saveHere()}
              >
                {t("idCard.saveOnly")}
              </button>
            )}
            <button className="dm-btn" type="button" onClick={close} disabled={updateAgent.isPending}>
              {t("agents.cancel")}
            </button>
          </div>
          {shared ? null : <p className="ap-hint">{t("idCard.saveOnlyDesc")}</p>}
        </form>
      ) : (
        <>
          <div className="ap-actions">
            <button
              className={"home-btn" + (saved?.intro ? " primary" : "")}
              type="button"
              aria-expanded={sharing}
              onClick={() => setSharing((open) => !open)}
              data-testid="agent-share"
            >
              {t("share.button")}
            </button>
            <button
              className="home-btn"
              type="button"
              onClick={() => {
                setEdit(start());
                setSharing(false);
                setNote(null);
              }}
              data-testid="agent-profile-edit"
            >
              {t("agents.profileEdit")}
            </button>
          </div>
          {sharing ? <AgentSharePanel agent={agent} card={false} /> : null}
        </>
      )}
      {confirming && edit ? (
        <PublishCardDialog
          agent={agent}
          card={fromForm(edit)}
          changes={textsOf(edit)}
          onClose={() => setConfirming(false)}
          onDone={() => {
            close();
            if (!shared) setSharing(true);
            setNote({ tone: "ok", text: t(shared ? "agents.bannerProfileUpdated" : "share.on") });
          }}
        />
      ) : null}
    </div>
  );
}

/** ① The lead: ask the AI the person already uses, paste its answer. */
function AskYourAi({ onAnswer }: { onAnswer: (answer: string) => void }) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const [open, setOpen] = useState(false);
  const prompt = t("idCard.prompt");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied("ok");
    } catch {
      setCopied("failed");
      setOpen(true);
    }
  };
  return (
    <section className="ic-ask" data-testid="card-ask-ai">
      <h4>{t("idCard.askTitle")}</h4>
      <p>{t("idCard.askDesc")}</p>
      <button type="button" className="home-btn primary" onClick={() => void copy()}>
        {t("idCard.copyPrompt")}
      </button>
      <span className="sh-note" role="status">
        {copied ? t(copied === "ok" ? "idCard.promptCopied" : "idCard.promptCopyFailed") : ""}
      </span>
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{t("idCard.showPrompt")}</summary>
        <textarea className="sh-text" readOnly rows={9} value={prompt} aria-label={t("idCard.showPrompt")} onFocus={(event) => event.currentTarget.select()} />
      </details>
      <label className="ap-field">
        <span>{t("idCard.pasteLabel")}</span>
        <textarea
          className="input"
          rows={3}
          value={answer}
          placeholder={t("idCard.pastePlaceholder")}
          onChange={(event) => {
            setAnswer(event.target.value);
            onAnswer(event.target.value);
          }}
        />
      </label>
    </section>
  );
}

function CardTextField({
  field,
  edit,
  over,
  onChange,
}: {
  field: Exclude<CardField, "intro">;
  edit: CardForm;
  over: CardField[];
  onChange: (change: Partial<CardForm>) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={t(`idCard.${field}Label`)} over={over.includes(field)} limit={t(`idCard.${field}Limit`)}>
      {(props) =>
        field === "topics" ? (
          <textarea {...props} rows={3} value={edit.topics} placeholder={t("idCard.topicsHint")} onChange={(event) => onChange({ topics: event.target.value })} />
        ) : (
          <input {...props} value={edit[field]} placeholder={t(`idCard.${field}Hint`)} onChange={(event) => onChange({ [field]: event.target.value })} />
        )
      }
    </Field>
  );
}

function Field({
  label,
  count,
  help,
  over = false,
  limit,
  children,
}: {
  label: string;
  count?: string;
  help?: string;
  over?: boolean;
  /** Shown when the field is over it. */
  limit?: string;
  children: (props: { id: string; className: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const foot = over && limit ? limit : (help ?? count);
  return (
    <div className="ap-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, className: "input", "aria-invalid": over, "aria-describedby": foot ? `${id}-foot` : undefined })}
      {foot ? (
        <span id={`${id}-foot`} className={"ap-count" + (over ? " over" : "") + (help ? " help" : "")}>
          {foot}
        </span>
      ) : null}
    </div>
  );
}
