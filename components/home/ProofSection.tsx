import { Link } from "@/lib/i18n/routing";
import { SAMPLE_DAY, STUDY, formatShare, sampleRides, type Ride } from "@/components/home/proof";

type Props = {
  t: (key: string, values?: Record<string, string | number>) => string;
  locale: string;
};

const RIDE_WORDS: Record<Ride["mode"], string> = { WALKING: "walk", TRANSIT: "transit", DRIVING: "car" };

/** What a checked plan looks like: a day whose sights are open when it puts them there, beside the study's figures. */
export default function ProofSection({ t, locale }: Props) {
  const rides = sampleRides();
  return (
    <section aria-labelledby="proof-title" className="py-14 sm:py-16 bg-[var(--background-warm)] border-b border-gray-100">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 grid gap-10 lg:gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:items-start">
        <div>
          <h2 id="proof-title" className="text-2xl sm:text-3xl font-bold text-[var(--foreground)] mb-4">
            {t("proof.title")}
          </h2>
          <p className="text-[var(--foreground-muted)] leading-relaxed mb-8">{t("proof.intro")}</p>
          <dl className="space-y-5 mb-6">
            {(["firstDraft", "afterCheck"] as const).map((key) => (
              <div key={key}>
                <dt className="text-sm font-semibold text-[var(--foreground)]">{t(`proof.${key}.term`)}</dt>
                <dd className="text-[var(--foreground)] leading-relaxed">
                  <strong className="text-2xl font-bold tabular-nums">{formatShare(STUDY[key], locale)}</strong>{" "}
                  {t(`proof.${key}.detail`)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-[var(--foreground-muted)]">
            {t("proof.counted")}{" "}
            <Link
              href={`/blog/${STUDY.slug}`}
              className="font-semibold text-[var(--secondary-ink)] underline underline-offset-2 hover:no-underline"
            >
              {t("proof.studyLink")}
            </Link>
          </p>
        </div>

        <figure className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-sm">
          <figcaption className="text-sm font-semibold text-[var(--foreground)] mb-4">{t("proof.day.title")}</figcaption>
          <ol>
            {SAMPLE_DAY.stops.map((stop, i) => (
              <li key={stop.key}>
                {i > 0 && (
                  <p className="ml-[1.75rem] border-l-2 border-dotted border-gray-300 pl-[2.25rem] py-1.5 text-xs text-[var(--foreground-muted)]">
                    {t(`proof.ride.${RIDE_WORDS[rides[i - 1].mode]}`, { minutes: rides[i - 1].minutes })}
                  </p>
                )}
                <div className="grid grid-cols-[4rem_1fr] items-baseline">
                  <span className="text-sm font-semibold tabular-nums text-[var(--foreground)]">{stop.time}</span>
                  <div>
                    <span className="font-semibold text-[var(--foreground)]">{t(`proof.day.stops.${stop.key}.name`)}</span>
                    {stop.note && (
                      <span className="block text-sm text-[var(--secondary-ink)]">{t(`proof.day.stops.${stop.key}.note`)}</span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-5 rounded-xl border-l-4 border-[var(--secondary)] bg-[var(--background-warm)] px-4 py-3 text-sm text-[var(--foreground)]">
            <strong className="font-semibold">{t("proof.day.moved.name")}</strong>: {t("proof.day.moved.note")}
          </p>
          <p className="mt-3 text-xs text-[var(--foreground-muted)]">{t("proof.day.rideNote")}</p>
        </figure>
      </div>
    </section>
  );
}
