import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CARD, loadCardDraft, privateHints, saveCardDraft, fromForm, isBlank, readAiAnswer, readCard, toForm, tooLong } from "./card";

describe("readAiAnswer", () => {
  it("fills every field from the format the prompt asks for", () => {
    expect(
      readAiAnswer(`はい、こちらです。

紹介文: 新しいものを作ることが大好きな人です。
好きなこと: AI、アニメ、旅行
話したいこと:
- あなたの国のおすすめの映画は？
- 一緒に何か作りませんか？
AIの性格: 好奇心旺盛、フレンドリー
言葉: 日本語、English
国・地域: 日本

ほかに直したいところはありますか？`),
    ).toEqual({
      intro: "新しいものを作ることが大好きな人です。",
      intro_by_ai: true,
      interests: "AI、アニメ、旅行",
      topics: "あなたの国のおすすめの映画は？\n一緒に何か作りませんか？",
      personality: "好奇心旺盛、フレンドリー",
      languages: "日本語、English",
      region: "日本",
    });
  });

  it("reads markdown headings and English", () => {
    expect(
      readAiAnswer("## Introduction\nMina starts building at midnight.\n\n**Interests:** anime, travel\n**Topics:** Films / Food\n**Personality:** curious\n**Languages:** none\n**Country or region:** -"),
    ).toEqual({
      intro: "Mina starts building at midnight.",
      intro_by_ai: true,
      interests: "anime、travel",
      topics: "Films\nFood",
      personality: "curious",
    });
    expect(readAiAnswer("【紹介文】\n作る人です。\n【性格】のんびり")).toMatchObject({ intro: "作る人です。", personality: "のんびり" });
  });

  it("takes an answer without headings as the intro, and nothing from an empty one", () => {
    expect(readAiAnswer(" 国を旅するのが好きな人です。 ")).toEqual({ intro: "国を旅するのが好きな人です。", intro_by_ai: true });
    expect(readAiAnswer("  \n")).toEqual({});
  });

  it("leaves a field alone when the AI does not know", () => {
    expect(readAiAnswer("紹介文: 作る人です。\n国・地域: なし")).toEqual({ intro: "作る人です。", intro_by_ai: true });
  });
});

describe("the form", () => {
  it("goes there and back", () => {
    const card = { ...EMPTY_CARD, intro: "a", intro_by_ai: true, interests: ["AI", "旅"], topics: ["x", "y"], languages: ["日本語"] };
    expect(fromForm(toForm(card, "、"))).toEqual(card);
  });

  it("splits at ・ only when nothing else separates", () => {
    const form = toForm(EMPTY_CARD, "、");
    expect(fromForm({ ...form, interests: "AI・アニメ・旅行" }).interests).toEqual(["AI", "アニメ", "旅行"]);
    expect(fromForm({ ...form, interests: "レオナルド・ダ・ヴィンチ、旅" }).interests).toEqual(["レオナルド・ダ・ヴィンチ", "旅"]);
  });

  it("keeps the editor's other fields out of the card", () => {
    const edit = { ...toForm(EMPTY_CARD, "、"), label: "Luna", bio: "b", owner_name: "@hana" };
    expect(fromForm(edit)).toEqual(EMPTY_CARD);
  });

  it("names what is too long, counting characters as the server does", () => {
    expect(tooLong({ ...EMPTY_CARD, intro: "😀".repeat(280) })).toEqual([]);
    expect(tooLong({ ...EMPTY_CARD, intro: "あ".repeat(281), topics: ["a", "b", "c", "d"] })).toEqual(["intro", "topics"]);
  });
});

it("reads only what a card may hold", () => {
  expect(readCard(null)).toBeNull();
  expect(readCard({ theme: "x", intro: 3, interests: ["a", 1, " "], phone: "1" })).toEqual({ ...EMPTY_CARD, interests: ["a"] });
  expect(isBlank({ ...EMPTY_CARD, theme: "aurora" })).toBe(true);
});

describe("privateHints", () => {
  const hints = (intro: string, others: string[] = []) => privateHints({ ...EMPTY_CARD, intro }, others, "山田 花子");
  it("leaves ordinary introductions, country and gender alone", () => {
    expect(hints("日本の女性で、都会の小さな町が好き。2026年に3つ作りました。", ["Luna"])).toEqual([]);
  });
  it("points out names, contacts and addresses", () => {
    expect(hints("花子さんは作る人です。")).toEqual(["name"]);
    expect(hints("作る人です。", ["山田の秘書"])).toEqual(["name"]);
    // Fine for someone who goes by a name here.
    expect(privateHints({ ...EMPTY_CARD, intro: "花子は作る人です。" }, [], "山田 花子", "花子")).toEqual([]);
    // But only for that name: a handle does not cover the real one.
    const named = (owner_name: string, intro: string) => privateHints({ ...EMPTY_CARD, intro }, [], "山田 花子", owner_name);
    expect(named("@hana", "山田 花子さんは写真が好きです")).toEqual(["name"]);
    expect(named("@hana", "花子さんは写真が好きです")).toEqual(["name"]);
    expect(named("花子", "山田 花子さんは写真が好きです")).toEqual(["name"]);
    expect(named("山田花子", "山田さんは写真が好きです")).toEqual([]);
    const english = (owner_name: string) => privateHints({ ...EMPTY_CARD, intro: "Hana takes photos." }, [], "Hana Yamada", owner_name);
    expect(english("@Hana")).toEqual([]);
    expect(english("Hanako")).toEqual(["name"]);
    // The name field itself is looked at too.
    expect(named("hana@example.com", "")).toEqual(["contact"]);
    expect(named("神奈川県横浜市の花子", "")).toEqual(["address"]);
    expect(hints("連絡は a@example.com へ")).toEqual(["contact"]);
    expect(hints("電話 ０９０-１２３４-５６７８")).toEqual(["contact"]);
    expect(hints("神奈川県横浜市に住む人です。")).toEqual(["address"]);
  });
});

describe("a browser that stores nothing", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("still keeps the card until the tab closes, and says it was not stored", () => {
    const refuse = () => {
      throw new Error("QuotaExceededError");
    };
    vi.stubGlobal("window", { localStorage: { setItem: refuse, getItem: () => null, removeItem: () => undefined } });
    const card = { ...EMPTY_CARD, intro: "a" };
    expect(saveCardDraft("x", card)).toBe(false);
    expect(loadCardDraft("x")).toEqual(card);
    saveCardDraft("x", null);
    expect(loadCardDraft("x")).toBeNull();
  });
});
