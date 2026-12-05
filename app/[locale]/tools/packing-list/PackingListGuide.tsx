/**
 * The help under the packing list tool: how it works, what each climate asks for,
 * and the questions people have about it. Server-rendered, so it is on the page
 * before the tool loads.
 */

const STEPS = ["where", "trip", "pack"] as const;
const CLIMATES = ["hot", "cold", "rain", "dry", "mixed"] as const;
const QUESTIONS = ["free", "forecast", "plugs", "stops", "save", "plan"] as const;

export interface PackingGuideWords {
  howTitle: string;
  steps: { title: string; body: string }[];
  climatesTitle: string;
  climatesIntro: string;
  climates: { title: string; body: string }[];
  faqTitle: string;
  faq: { q: string; a: string }[];
}

/** The guide's words from the `tools.packingGuide` messages. */
export function guideWords(t: (key: string) => string): PackingGuideWords {
  return {
    howTitle: t("howTitle"),
    steps: STEPS.map((key) => ({ title: t(`steps.${key}.title`), body: t(`steps.${key}.body`) })),
    climatesTitle: t("climatesTitle"),
    climatesIntro: t("climatesIntro"),
    climates: CLIMATES.map((key) => ({ title: t(`climates.${key}.title`), body: t(`climates.${key}.body`) })),
    faqTitle: t("faqTitle"),
    faq: QUESTIONS.map((key) => ({ q: t(`faq.${key}.q`), a: t(`faq.${key}.a`) })),
  };
}

export default function PackingListGuide({ words }: { words: PackingGuideWords }) {
  return (
    <div className="mt-16 space-y-12 text-slate-700">
      <section aria-labelledby="packing-guide-how">
        <h2 id="packing-guide-how" className="text-2xl font-bold text-slate-900 tracking-tight">
          {words.howTitle}
        </h2>
        <ol className="mt-5 space-y-5">
          {words.steps.map((step, i) => (
            <li key={step.title} className="flex gap-4">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white"
              >
                {i + 1}
              </span>
              <div>
                <h3 className="font-semibold text-slate-900">{step.title}</h3>
                <p className="mt-1 leading-relaxed">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="packing-guide-climates">
        <h2 id="packing-guide-climates" className="text-2xl font-bold text-slate-900 tracking-tight">
          {words.climatesTitle}
        </h2>
        <p className="mt-3 leading-relaxed">{words.climatesIntro}</p>
        <dl className="mt-5 divide-y divide-slate-200 border-y border-slate-200">
          {words.climates.map((climate) => (
            <div key={climate.title} className="py-4 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-6">
              <dt className="font-semibold text-slate-900">{climate.title}</dt>
              <dd className="mt-1 sm:mt-0 leading-relaxed">{climate.body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="packing-guide-faq">
        <h2 id="packing-guide-faq" className="text-2xl font-bold text-slate-900 tracking-tight">
          {words.faqTitle}
        </h2>
        <div className="mt-5 space-y-6">
          {words.faq.map((item) => (
            <div key={item.q}>
              <h3 className="font-semibold text-slate-900">{item.q}</h3>
              <p className="mt-1 leading-relaxed">{item.a}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
