import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Link } from "@/lib/i18n/routing";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Metadata } from "next";
import PackingListClient from "./PackingListClient";
import PackingListGuide, { guideWords } from "./PackingListGuide";
import {
  generateBreadcrumbSchema,
  jsonLdScriptProps,
} from "@/lib/seo/structured-data";
import { ogImages } from "@/lib/seo/og-image";
import { buildAlternates, SITE_URL } from "@/lib/seo/canonical";


const META: Record<string, { title: string; description: string }> = {
  pt: {
    title:
      "Gerador de Lista de Bagagem com AI",
    description:
      "Receba uma lista de bagagem personalizada em segundos. Nossa AI considera o clima do destino, as tomadas locais e suas atividades. Grátis, sem cadastro.",
  },
  en: {
    title:
      "Free AI Packing List Generator",
    description:
      "Get a packing list personalized to your trip. Our AI factors in destination weather, local outlets, and your planned activities. No signup, free forever.",
  },
  it: {
    title:
      "Generatore di Liste Bagaglio con AI",
    description:
      "Ricevi una lista bagaglio personalizzata per il tuo viaggio. La nostra AI considera clima, prese elettriche e le tue attività. Gratis, senza registrazione.",
  },
  es: {
    title:
      "Generador de Lista de Equipaje con AI",
    description:
      "Recibe una lista de equipaje personalizada para tu viaje. Nuestra AI considera el clima, los enchufes locales y tus actividades. Gratis, sin registro.",
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const m = META[locale] || META.en;
  const alternates = buildAlternates("/tools/packing-list", { locale });
  return {
    // `absolute` opts out of the root "%s | MonkeyTravel" template.
    // Generic commercial terms; the brand costs 15 of ~60 chars.
    title: { absolute: m.title },
    description: m.description,
    alternates,
    openGraph: {
      siteName: "MonkeyTravel",
      title: m.title,
      description: m.description,
      url: alternates.canonical,
      type: "website",
      images: ogImages(m.title),
    },
  };
}

export default async function PackingListPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("tools.packingList");
  const tToolsLanding = await getTranslations("tools.landing");
  // namespace path is `common.breadcrumbs`, NOT `breadcrumbs` — same Day-7 fix
  // already applied to the visa-checker sibling. getTranslations("breadcrumbs")
  // finds no namespace and throws MISSING_MESSAGE on every SSR render.
  const tBreadcrumbs = await getTranslations("common.breadcrumbs");
  const tA11y = await getTranslations("common.a11y");
  const tGuide = await getTranslations("tools.packingGuide");

  const localePrefix = locale === "en" ? "" : `/${locale}`;
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: tBreadcrumbs("home"), url: SITE_URL },
    { name: tToolsLanding("breadcrumb"), url: `${SITE_URL}${localePrefix}/tools` },
    {
      name: t("breadcrumb"),
      url: `${SITE_URL}${localePrefix}/tools/packing-list`,
    },
  ]);


  return (
    <div className="min-h-screen flex flex-col bg-white">
      <script {...jsonLdScriptProps(breadcrumbSchema)} />
      <Navbar />
      <main className="flex-1 max-w-3xl mx-auto px-4 below-navbar pb-8 sm:pb-12 w-full">
        <nav className="text-sm text-slate-500 mb-4" aria-label={tA11y("breadcrumb")}>
          <Link href="/" className="hover:text-slate-700">
            {tBreadcrumbs("home")}
          </Link>
          <span className="mx-2">/</span>
          <Link href="/tools" className="hover:text-slate-700">
            {tToolsLanding("breadcrumb")}
          </Link>
          <span className="mx-2">/</span>
          <span className="text-slate-900">{t("breadcrumb")}</span>
        </nav>

        <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-3 tracking-tight">
          {t("h1")}
        </h1>
        <p className="text-lg text-slate-600 mb-8">{t("subtitle")}</p>

        <PackingListClient locale={locale} />
        <PackingListGuide words={guideWords(tGuide)} />
      </main>
      <Footer />
    </div>
  );
}
