import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import HostLinkBuilder, { type HostLinkLabels } from "@/components/hosts/HostLinkBuilder";
import { Link } from "@/lib/i18n/routing";
import { buildAlternates } from "@/lib/seo/canonical";
import { ogImages } from "@/lib/seo/og-image";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "hosts.meta" });
  const alternates = buildAlternates("/for-hosts", { locale });
  return {
    title: t("title"),
    description: t("description"),
    alternates,
    robots: { index: true, follow: true },
    openGraph: {
      siteName: "MonkeyTravel",
      title: t("title"),
      description: t("description"),
      url: alternates.canonical,
      type: "website",
      images: ogImages(t("title")),
    },
  };
}

const GETS = ["dates", "near", "picks", "checked"] as const;
const QUESTIONS = ["free", "account", "languages", "change", "print", "stats", "data"] as const;

/**
 * For people who host travellers: one link to put in a welcome message. Each
 * guest who opens it gets a plan around the host's place, with the host's
 * recommendations in it. The link is made in the browser from what the host
 * types, so there is no account and nothing to send.
 */
export default async function ForHostsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("hosts");

  const labels: HostLinkLabels = {
    title: t("builder.title"),
    place: t("builder.place"),
    placePlaceholder: t("builder.placePlaceholder"),
    area: t("builder.area"),
    areaHint: t("builder.areaHint"),
    areaPlaceholder: t("builder.areaPlaceholder"),
    city: t("builder.city"),
    cityPlaceholder: t("builder.cityPlaceholder"),
    optional: t("builder.optional"),
    pinLabel: t("builder.pinLabel"),
    pinHint: t("builder.pinHint"),
    pinPlaceholder: t("builder.pinPlaceholder"),
    pinned: t.raw("builder.pinned"),
    removePin: t("builder.removePin"),
    pinNone: t("builder.pinNone"),
    pinCredit: t("builder.pinCredit"),
    tips: t("builder.tips"),
    tipsHint: t("builder.tipsHint"),
    tipLabel: t.raw("builder.tipLabel"),
    tipExamples: [t("builder.tipExample1"), t("builder.tipExample2"), t("builder.tipExample3")],
    addTip: t("builder.addTip"),
    needed: t("builder.needed"),
    notPlain: t("builder.notPlain"),
    linkLabel: t("builder.linkLabel"),
    copyLink: t("builder.copyLink"),
    copied: t("builder.copied"),
    preview: t("builder.preview"),
    messageLabel: t("builder.messageLabel"),
    message: t.raw("builder.message"),
    messageNoTips: t.raw("builder.messageNoTips"),
    copyMessage: t("builder.copyMessage"),
    statsLabel: t("builder.statsLabel"),
    statsHint: t("builder.statsHint"),
    copyStats: t("builder.copyStats"),
    shareWhatsApp: t("builder.shareWhatsApp"),
    shareEmail: t("builder.shareEmail"),
    cardLabel: t("builder.cardLabel"),
    printPoster: t("builder.printPoster"),
    cardHint: t("builder.cardHint"),
    printCard: t("builder.printCard"),
    downloadCode: t("builder.downloadCode"),
    codeAlt: t("builder.codeAlt"),
    cardTitle: t.raw("builder.cardTitle"),
    cardBody: t.raw("builder.cardBody"),
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)]">
      <Navbar />
      <main className="flex-1">
        <section className="mx-auto max-w-5xl px-4 pb-12 pt-28 sm:px-6 sm:pt-32 lg:px-8">
          <h1 className="max-w-3xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">{t("hero.title")}</h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-700">{t("hero.subtitle")}</p>

          <div className="mt-10 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
            <HostLinkBuilder labels={labels} />
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-semibold tracking-tight text-slate-900">{t("gets.title")}</h2>
          <ul className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {GETS.map((key) => (
              <li key={key} className="border-l-2 border-[var(--primary)] pl-5">
                <h3 className="text-xl font-semibold text-slate-900">{t(`gets.${key}.title`)}</h3>
                <p className="mt-1.5 leading-relaxed text-slate-700">{t(`gets.${key}.body`)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="mx-auto max-w-5xl px-4 pb-20 pt-8 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-semibold tracking-tight text-slate-900">{t("faq.title")}</h2>
          <dl className="mt-6 max-w-3xl divide-y divide-slate-200">
            {QUESTIONS.map((key) => (
              <div key={key} className="py-5">
                <dt className="text-lg font-semibold text-slate-900">{t(`faq.${key}.q`)}</dt>
                <dd className="mt-1.5 leading-relaxed text-slate-700">{t(`faq.${key}.a`)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-8 max-w-3xl leading-relaxed text-slate-700">
            {t("guide.lead")}{" "}
            <Link href="/blog/local-recommendations-for-guests" className="font-medium text-slate-900 underline underline-offset-2">
              {t("guide.link")}
            </Link>
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
}
