"use client";

// The agent's card on its page (docs/50): what people see, the person's AI
// writing it, the fields to check, and sharing. Name and one-line text are
// saved to the account; everything else is stored only once it is public.

import { useEffect, useId, useState, type ReactNode } from "react";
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
import { useUpdateAgentMutation } from "../../lib/api/hooks";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { AgentSharePanel } from "./AgentSharePanel";
import { ContactCard } from "./ContactCard";

const BIO_MAX = 160;

type Edit = CardForm & { label: string; bio: string };

export function AgentCardEditor({ agent, owner }: { agent: Agent; owner?: string | null }) {
  const { t } = useTranslation();
  const updateAgent = useUpdateAgentMutation();
  const shared = agent.share_enabled === true;
  const [draft, setDraft] = useState<AgentCard | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [pasted, setPasted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Closing the card moves it back here, so look again when that changes.
  useEffect(() => setDraft(loadCardDraft(agent.id)), [agent.id, shared]);

  const saved = shared ? (agent.card ?? null) : draft;
  const start = (): Edit => ({
    ...toForm(saved ?? draft ?? EMPTY_CARD, t("idCard.separator")),
    label: agent.label,
    bio: agent.bio ?? "",
  });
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
    setEdit(null);
    setPasted(false);
  };

  const save = async (publish: boolean) => {
    if (!edit) return;
    const label = edit.label.trim();
    if (!label) {
      setNote({ tone: "error", text: t("agents.bannerNameEmpty") });
      return;
    }
    const next = fromForm(edit);
    setNote(null);
    try {
      const body = { label, bio: edit.bio.trim() };
      if (publish) {
        const result = await updateAgent.mutateAsync({ id: agent.id, body: { ...body, share_enabled: true, card: next } });
        // An API that does not know cards yet ignores them.
        if (!result.card) throw new Error("the card was not stored");
        saveCardDraft(agent.id, null);
      } else {
        if (label !== agent.label || body.bio !== (agent.bio ?? "")) {
          await updateAgent.mutateAsync({ id: agent.id, body });
        }
        const blank = isBlank(next) && next.theme === EMPTY_CARD.theme;
        if (!saveCardDraft(agent.id, blank ? null : next)) throw new Error("this browser keeps no drafts");
        setDraft(blank ? null : next);
      }
      close();
      if (publish && !shared) setSharing(true);
      setNote({ tone: "ok", text: t(publish ? (shared ? "agents.bannerProfileUpdated" : "share.on") : "idCard.savedHere") });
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
        owner={owner}
        bio={edit ? edit.bio : agent.bio}
        card={card}
      />
      {!edit && !shared && draft ? <p className="ap-hint">{t("idCard.draftNote")}</p> : null}

      {edit || !saved?.intro ? <AskYourAi agentName={agent.label} owner={owner} onAnswer={takeAnswer} /> : null}
      <p className={"sh-note" + (note?.tone === "error" ? " error" : "")} role="status" aria-live="polite">
        {note?.text ?? (pasted && edit ? t("idCard.filled") : "")}
      </p>

      {edit ? (
        <form
          className="ap-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void save(true);
          }}
        >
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
          <Field label={t("agents.nameLabel")}>
            {(props) => (
              <input
                {...props}
                value={edit.label}
                onChange={(event) => set({ label: event.target.value })}
                placeholder={t("agents.namePlaceholder")}
              />
            )}
          </Field>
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
                onClick={() => void save(false)}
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
    </div>
  );
}

/** ① The lead: ask the AI the person already uses, paste its answer. */
function AskYourAi({ agentName, owner, onAnswer }: { agentName: string; owner?: string | null; onAnswer: (answer: string) => void }) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const [open, setOpen] = useState(false);
  const person = owner?.trim();
  const prompt = t("idCard.prompt", { me: person ? t("idCard.promptName", { person }) : "", agent: agentName });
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
  over = false,
  limit,
  children,
}: {
  label: string;
  count?: string;
  over?: boolean;
  /** Shown when the field is over it. */
  limit?: string;
  children: (props: { id: string; className: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const foot = over && limit ? limit : count;
  return (
    <div className="ap-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, className: "input", "aria-invalid": over, "aria-describedby": foot ? `${id}-foot` : undefined })}
      {foot ? (
        <span id={`${id}-foot`} className={"ap-count" + (over ? " over" : "")}>
          {foot}
        </span>
      ) : null}
    </div>
  );
}
