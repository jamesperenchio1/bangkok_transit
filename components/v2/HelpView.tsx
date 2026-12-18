"use client";

import faq from "@/data/v2/faq.json";
import manifest from "@/data/v2/sources.json";
import type { Lang } from "@/lib/i18n";
import styles from "./HelpView.module.css";
import type { V2Strings } from "./strings";

interface FaqItem {
  id: string;
  category: string;
  question: { en: string; th: string };
  answer: { en: string; th: string };
  sources: string[];
}

const items = faq.items as FaqItem[];
const sourceTitle = new Map<string, string>(
  manifest.sources.map((source) => [source.id, source.title]),
);

/**
 * Short, offline, bilingual answers to the questions the rest of the UI
 * raises: why a line has no live times, why a fare is missing, what offline
 * means, and where the facts come from. Copy lives in data/v2/faq.json with
 * source ids checked against the provenance manifest.
 */
export function HelpView({ lang, s }: { lang: Lang; s: V2Strings }) {
  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{s.helpKicker}</p>
        <h1 className="v2-h1">{s.helpTitle}</h1>
        <p className="v2-small v2-muted">{s.helpSubtitle}</p>
      </header>

      <div className={styles.list}>
        {items.map((item) => {
          const sourceNames = item.sources
            .map((id) => sourceTitle.get(id))
            .filter((title): title is string => Boolean(title));
          return (
            <article key={item.id} className={`v2-card ${styles.item}`}>
              <h2 className={styles.question}>{item.question[lang]}</h2>
              <p className={`v2-body ${styles.answer}`}>{item.answer[lang]}</p>
              {sourceNames.length > 0 ? (
                <p className={styles.source}>
                  {s.helpSources}: {sourceNames.join(" · ")}
                </p>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
