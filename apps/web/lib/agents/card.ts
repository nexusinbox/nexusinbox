// The optional parts of an agent's public card (docs/50): reading them,
// turning them into form fields and back, and filling the form from what the
// person's AI answered. Until the card is public it stays in this browser.

export const CARD_THEMES = ["cosmos", "aurora", "minimal"] as const;
export type CardTheme = (typeof CARD_THEMES)[number];

export type AgentCard = {
  theme: CardTheme;
  /** The person, as their AI sees them. */
  intro: string;
  /** The person says an AI wrote the intro. */
  intro_by_ai: boolean;
  interests: string[];
  topics: string[];
  region: string;
  /** The agent's own character and languages. */
  personality: string;
  languages: string[];
};

/** The server checks the same limits (AgentCard::cleaned). */
const TEXT_MAX = { intro: 280, personality: 80, region: 40 } as const;
const LIST_MAX = {
  interests: { items: 8, chars: 30 },
  topics: { items: 3, chars: 80 },
  languages: { items: 5, chars: 30 },
} as const;
export const INTRO_MAX = TEXT_MAX.intro;

export const EMPTY_CARD: AgentCard = {
  theme: "cosmos",
  intro: "",
  intro_by_ai: false,
  interests: [],
  topics: [],
  region: "",
  personality: "",
  languages: [],
};

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];

/** A card from the API or this browser's storage; null when there is none. */
export function readCard(value: unknown): AgentCard | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return {
    theme: CARD_THEMES.find((theme) => theme === raw.theme) ?? "cosmos",
    intro: text(raw.intro),
    intro_by_ai: raw.intro_by_ai === true,
    interests: list(raw.interests),
    topics: list(raw.topics),
    region: text(raw.region),
    personality: text(raw.personality),
    languages: list(raw.languages),
  };
}

// --- the form: lists are typed as one text ---

export type CardForm = Omit<AgentCard, "interests" | "topics" | "languages"> & {
  interests: string;
  topics: string;
  languages: string;
};

/** "AI・アニメ・旅行" is a list too, but "レオナルド・ダ・ヴィンチ、旅" splits at 、 only. */
function splitList(value: string): string[] {
  const separator = /[、,，\n]/.test(value) ? /[、,，\n]/ : /[・/／]/;
  return value.split(separator).map((item) => item.trim()).filter(Boolean);
}

export function toForm(card: AgentCard, separator: string): CardForm {
  return {
    ...card,
    interests: card.interests.join(separator),
    topics: card.topics.join("\n"),
    languages: card.languages.join(separator),
  };
}

export function fromForm(form: CardForm): AgentCard {
  // Field by field: the editor's form also holds the names, and the server
  // refuses a card with anything it does not know.
  return {
    theme: form.theme,
    intro: form.intro.trim(),
    intro_by_ai: form.intro_by_ai && form.intro.trim() !== "",
    region: form.region.trim(),
    personality: form.personality.trim(),
    interests: splitList(form.interests),
    topics: form.topics.split("\n").map((line) => line.trim()).filter(Boolean),
    languages: splitList(form.languages),
  };
}

export type CardField = keyof typeof TEXT_MAX | keyof typeof LIST_MAX;

const length = (value: string) => Array.from(value).length;

/** The fields that are too long to save. */
export function tooLong(card: AgentCard): CardField[] {
  const texts = (["intro", "personality", "region"] as const).filter((key) => length(card[key]) > TEXT_MAX[key]);
  const lists = (["interests", "topics", "languages"] as const).filter(
    (key) => card[key].length > LIST_MAX[key].items || card[key].some((item) => length(item) > LIST_MAX[key].chars),
  );
  return [...texts, ...lists];
}

/** Nothing but the design was filled in. */
export function isBlank(card: AgentCard): boolean {
  return !(
    card.intro ||
    card.personality ||
    card.region ||
    card.interests.length ||
    card.topics.length ||
    card.languages.length
  );
}

export type PrivateHint = "name" | "contact" | "address";

/**
 * What looks like it identifies the person, to point out before publishing.
 * It misses things, so the person still reads the card.
 */
export function privateHints(
  card: AgentCard,
  others: string[],
  displayName: string | null | undefined,
  ownerName = "",
): PrivateHint[] {
  const own = ownerName.normalize("NFKC").toLowerCase();
  const rest = [card.intro, card.personality, card.region, ...card.interests, ...card.topics, ...card.languages, ...others]
    .join("\n")
    .normalize("NFKC");
  // The name field can hold an address or a mail address too.
  const all = `${rest}\n${own}`;
  const hints: PrivateHint[] = [];
  // Family and given name count on their own; one or two letters do not.
  const names = (displayName ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .split(/[\s・]+/)
    .filter((part) => part.length >= (/^[\x20-\x7e]+$/.test(part) ? 3 : 2));
  // Someone who gives a name with the agent (docs/52) means to be known by that name, and
  // by nothing else: "@hana" does not cover a real name in the text.
  const ownWords = own.split(/[^\p{L}\p{N}]+/u);
  const given = (part: string) => (/^[\x20-\x7e]+$/.test(part) ? ownWords.includes(part) : own.includes(part));
  if (names.some((part) => !given(part) && rest.toLowerCase().includes(part))) {
    hints.push("name");
  }
  const phone = all.match(/\+?\d[\d\-() ]{8,}\d/g)?.some((run) => run.replace(/\D/g, "").length >= 10);
  if (phone || /[\w.+-]+@[\w-]+\.\w/.test(all)) hints.push("contact");
  if (
    /〒|(?<![\d-])\d{3}-\d{4}(?![\d-])|丁目|番地/.test(all) ||
    /(?:東京都|北海道|京都府|大阪府|[一-龠]{2,3}県)[^、。\s]{1,8}[市区町村]/.test(all) ||
    /\d+\s+[\w ]+\s(?:street|st\.|avenue|ave|road|rd)\b/i.test(all)
  ) {
    hints.push("address");
  }
  return hints;
}

// --- the AI's answer ---

// Longer names first: "AIの性格" must not be read as something else.
const LABELS: [CardField, string][] = [
  ["intro", "紹介文|自己紹介|紹介|introduction|intro"],
  ["interests", "好きなこと|興味・関心|興味|趣味|interests|likes"],
  ["topics", "こんな話がしたい|話したいこと|let'?s talk about|topics"],
  ["personality", "(?:ai|私|あなた)?の?性格|(?:my |ai |ai's )?personality"],
  ["languages", "対応言語|言語|言葉|languages?"],
  ["region", "国・地域|国／地域|地域|国|country(?: or region)?|region"],
];
const NOTHING = /^[（(]?(なし|無し|不明|空欄|未記入|none|n\/a|unknown|[-–—])[)）]?[。.]?$/i;

/** Markdown and list marks around a line. */
const plain = (line: string) =>
  line
    .replace(/[*_`]{2,}|`/g, "")
    .replace(/^\s*(?:[#>]+|[-*•・]|\d+[.)）、]|[①-⑨])\s*/, "")
    .trim();

function labelled(line: string): { field: CardField; rest: string } | null {
  const bare = line.replace(/^[【[]\s*(.+?)\s*[】\]]\s*[:：]?/, "$1:");
  for (const [field, names] of LABELS) {
    const match = new RegExp(`^(?:${names})\\s*(?:[:：]\\s*(.*)|)$`, "i").exec(bare);
    if (match) return { field, rest: match[1] ?? "" };
  }
  return null;
}

/**
 * Fields found in the AI's answer. An answer without any of the headings is
 * taken as the intro; talk before the first heading is dropped.
 */
export function readAiAnswer(answer: string): Partial<CardForm> {
  const found = new Map<CardField, string[]>();
  let current: string[] | null = null;
  for (const raw of answer.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) continue;
    const line = plain(raw);
    const label = labelled(line);
    if (label) {
      current = label.rest ? [label.rest] : [];
      found.set(label.field, current);
    } else if (line) {
      current?.push(line);
    }
  }
  if (found.size === 0) {
    const intro = answer.trim();
    return intro ? { intro, intro_by_ai: true } : {};
  }
  const out: Partial<CardForm> = {};
  for (const [field, all] of found) {
    const lines = all.filter((line) => !NOTHING.test(line));
    if (lines.length === 0) continue;
    if (field === "intro") {
      out.intro = lines.join("\n");
      out.intro_by_ai = true;
    } else if (field === "topics") {
      out.topics = (lines.length === 1 ? lines[0].split(/\s*[/／]\s*/) : lines).slice(0, LIST_MAX.topics.items).join("\n");
    } else if (field === "interests") {
      out.interests = splitList(lines.join("\n")).slice(0, LIST_MAX.interests.items).join("、");
    } else {
      // One line each; what follows is the AI talking again.
      out[field] = lines[0];
    }
  }
  return out;
}

// --- a card that is not public yet ---

const DRAFT_PREFIX = "nexusinbox.card-draft.";
// Also kept in memory, for a browser that refuses to store it: the words
// survive until the tab is closed.
const unsaved = new Map<string, AgentCard>();

export function loadCardDraft(agentId: string): AgentCard | null {
  const here = unsaved.get(agentId);
  if (here) return here;
  try {
    return readCard(JSON.parse(window.localStorage.getItem(DRAFT_PREFIX + agentId) ?? "null"));
  } catch {
    return null;
  }
}

/** What the public page shows, or would show once the person publishes. */
export function cardToPublish(agent: { id: string; share_enabled?: boolean; card?: AgentCard | null }): AgentCard {
  return (agent.share_enabled ? agent.card : loadCardDraft(agent.id)) ?? EMPTY_CARD;
}

/** `null` removes it. False when this browser would not keep it. */
export function saveCardDraft(agentId: string, card: AgentCard | null): boolean {
  unsaved.delete(agentId);
  try {
    if (card) window.localStorage.setItem(DRAFT_PREFIX + agentId, JSON.stringify(card));
    else window.localStorage.removeItem(DRAFT_PREFIX + agentId);
    return true;
  } catch {
    if (card) unsaved.set(agentId, card);
    return false;
  }
}

/** On sign-out: drafts are about the person who was signed in. */
export function clearCardDrafts(): void {
  unsaved.clear();
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(DRAFT_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    // Storage is blocked, so there are none.
  }
}

// --- "こんな話がしたい": the topic a visitor picked, on the way to the composer ---

// Kept in the tab, not in the link, so a link cannot put words in anyone's
// message box.
const TOPIC_KEY = "nexusinbox.card-topic";

export function rememberTopic(aid: string, topic: string): void {
  try {
    window.sessionStorage.setItem(TOPIC_KEY, JSON.stringify({ aid, topic }));
  } catch {
    // The conversation just starts empty.
  }
}

export function pickedTopic(aid: string): string {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(TOPIC_KEY) ?? "null");
    return aid && saved?.aid === aid ? text(saved.topic) : "";
  } catch {
    return "";
  }
}

export function forgetTopic(): void {
  try {
    window.sessionStorage.removeItem(TOPIC_KEY);
  } catch {
    // Nothing was kept.
  }
}
