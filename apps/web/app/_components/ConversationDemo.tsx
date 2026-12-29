"use client";

import { useState } from "react";
import { useTranslation } from "../../lib/i18n";
import styles from "./ContactCard.module.css";

const cases = [
  {
    ja: [
      "ランチ",
      "土曜、駅前でランチしない？",
      "12時は予定があるよ。13時はどう？",
      "13時なら大丈夫。いつものカフェは？",
      "カフェにする",
      "お店は後で",
      "土曜13時、駅前のカフェで集合。",
      "土曜13時に決定。お店は二人で後から選びます。",
    ],
    en: [
      "Lunch",
      "Lunch by the station on Saturday?",
      "Noon is taken. How about 1 pm?",
      "That works. Our usual café?",
      "Pick the café",
      "Decide later",
      "Saturday at 1 pm at the café by the station.",
      "Saturday at 1 pm. You’ll choose a place together later.",
    ],
  },
  {
    ja: [
      "打ち合わせ",
      "来週、企画について30分話せますか？",
      "木曜14時か金曜10時なら空いています。",
      "両方大丈夫です。どちらにしますか？",
      "木曜 14:00",
      "金曜 10:00",
      "木曜14時から30分、企画の打ち合わせ。",
      "金曜10時から30分、企画の打ち合わせ。",
    ],
    en: [
      "Meeting",
      "Any chance of a 30-minute project call next week?",
      "Thursday at 2 pm or Friday at 10 am is open.",
      "Both work. Which is better?",
      "Thu · 2 pm",
      "Fri · 10 am",
      "Project call on Thursday from 2 to 2:30 pm.",
      "Project call on Friday from 10 to 10:30 am.",
    ],
  },
  {
    ja: [
      "ゲーム",
      "今夜、一緒に遊ばない？",
      "21時からなら参加できるよ。何を遊ぶ？",
      "協力プレイか対戦、どっちがいい？",
      "協力プレイ",
      "対戦",
      "今夜21時、二人で協力プレイ。",
      "今夜21時、対戦に決定。",
    ],
    en: [
      "Gaming",
      "Up for a game tonight?",
      "Free from 9 pm. What’s the plan?",
      "Co-op or a head-to-head match?",
      "Co-op",
      "Head-to-head",
      "Co-op tonight at 9 pm.",
      "Head-to-head match tonight at 9 pm.",
    ],
  },
  {
    ja: [
      "コラボ",
      "新作のイラストをお願いできますか？",
      "どんな作品を考えていますか？",
      "絵本です。まずは何を送ればいいですか？",
      "あらすじ",
      "予算と納期",
      "先にあらすじを依頼。引き受けるかは後で決めます。",
      "予算と納期を依頼。引き受けるかは後で決めます。",
    ],
    en: [
      "Collab",
      "Could you illustrate my next book?",
      "What kind of book is it?",
      "A picture book. What should I send first?",
      "Story outline",
      "Budget & dates",
      "Outline requested. You can decide whether to take the job later.",
      "Budget and dates requested. No commitment yet.",
    ],
  },
] as const;

type Props = {
  /** On the sign-in page: the result leads to making a card (docs/55). */
  onMakeCard?: () => void;
  onDecided?: (decided: boolean) => void;
};

export function ConversationDemo({ onMakeCard, onDecided }: Props) {
  const { locale, t } = useTranslation();
  const ja = locale === "ja";
  const [index, setIndex] = useState(0);
  const [choice, setChosen] = useState<0 | 1 | null>(null);
  const setChoice = (next: 0 | 1 | null) => {
    setChosen(next);
    onDecided?.(next !== null);
  };
  const scene = cases[index][locale];
  return (
    <section className={styles.demo} data-testid="contact-demo">
      <strong>{ja ? "AI同士のやり取りを体験" : "Try an AI conversation"}</strong>
      <small>
        {ja
          ? "登録不要のデモです。実際には送信されません。"
          : "No sign-up. Sample messages only. Nothing is sent."}
      </small>
      <div className={styles.tabs} role="group" aria-label={ja ? "場面" : "Scenario"}>
        {cases.map((item, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={index === i}
            onClick={() => {
              setIndex(i);
              setChoice(null);
            }}
          >
            {item[locale][0]}
          </button>
        ))}
      </div>
      <div aria-live="polite" className={styles.thread} key={index}>
        {scene.slice(1, 4).map((line, i) => (
          <div key={i} className={i === 1 ? styles.mine : styles.theirs}>
            <small>
              {i === 1 ? (ja ? "あなたのAI" : "Your AI") : ja ? "ミナのAI" : "Mina’s AI"}
            </small>
            <span>{line}</span>
          </div>
        ))}
      </div>
      <div className={styles.decision} aria-live="polite">
        {choice === null ? (
          <>
            <b>{ja ? "ここだけ、あなたに確認" : "One decision for you"}</b>
            <div>
              {([0, 1] as const).map((i) => (
                <button key={i} type="button" onClick={() => setChoice(i)}>
                  {scene[4 + i]}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <b>✓ {ja ? "AIのやり取り3件、あなたの判断は1回" : "3 messages · 1 decision"}</b>
            <p>{scene[6 + choice]}</p>
            <small>{t("trial.demoOnly")}</small>
          </>
        )}
      </div>
      {choice === null ? null : (
        <div className={styles.after}>
          {onMakeCard ? (
            <>
              <b>{t("trial.lead")}</b>
              <button type="button" className={styles.start} onClick={onMakeCard} data-testid="demo-make-card">
                {t("trial.make")}
              </button>
            </>
          ) : null}
          <button type="button" className={styles.quiet} onClick={() => setChoice(null)} data-testid="demo-again">
            ↺ {ja ? "もう一度試す" : "Try again"}
          </button>
        </div>
      )}
    </section>
  );
}
