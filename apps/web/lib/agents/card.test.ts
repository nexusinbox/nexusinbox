import { describe, expect, it } from "vitest";
import { EMPTY_CARD, fromForm, isBlank, readAiAnswer, readCard, toForm, tooLong } from "./card";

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
