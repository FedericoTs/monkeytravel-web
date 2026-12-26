import Navbar from "@/components/Navbar";

/**
 * Content freshness signal for the WebPage schema. Bump ONLY when this
 * page's copy actually changes — never automate it.
 */
const CONTENT_UPDATED = '2026-11-07';
import {
  generateBreadcrumbSchema,
  generateWebPageSchema,
  jsonLdScriptProps,
} from "@/lib/seo/structured-data";
import Footer from "@/components/Footer";
import { Link } from "@/lib/i18n/routing";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Metadata } from "next";
import { ogImages } from "@/lib/seo/og-image";
import PassportLinks from "@/components/tools/PassportLinks";
import { buildAlternates } from "@/lib/seo/canonical";


const META: Record<string, { title: string; description: string }> = {
  pt: {
    title: "Ferramentas de Viagem Grátis — Bagagem e Vistos",
    description:
      "Ferramentas de viagem gratuitas que economizam horas de planejamento. Lista de bagagem personalizada com AI, requisitos de visto e mais. Sem cadastro.",
  },
  en: {
    title: "Free Travel Tools — Packing List, Visa Checker & More",
    description:
      "Free travel tools that save you hours of trip planning. AI-personalized packing list, visa requirements, and more. No signup required.",
  },
  it: {
    title:
      "Strumenti di Viaggio Gratuiti — Bagaglio e Visti",
    description:
      "Strumenti gratuiti che ti fanno risparmiare ore di pianificazione. Lista bagaglio personalizzata con AI, requisiti visa e altro. Senza registrazione.",
  },
  es: {
    title:
      "Herramientas de Viaje Gratis — Equipaje y Visados",
    description:
      "Herramientas gratuitas que te ahorran horas de planificación. Lista de equipaje con AI, requisitos de visa y más. Sin registro.",
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const m = META[locale] || META.en;
  const alternates = buildAlternates("/tools", { locale });
  return {
    // `absolute` opts out of the root "%s | MonkeyTravel" template.
    // These pages target generic commercial terms where the brand buys
    // nothing and costs 15 of ~60 rendered characters. Homepage keeps it.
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

export default async function ToolsLandingPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("tools.landing");
  const tCheckPlan = await getTranslations("tools.checkPlan");
  const tPassport = await getTranslations("passport");
  const tMatch = await getTranslations("match");
  const tA11y = await getTranslations("common.a11y");
  const tCrumbs = await getTranslations("common.breadcrumbs");

  const tools = [
    {
      slug: "where-should-i-go",
      href: "/where-should-i-go",
      icon: "🧭",
      title: tMatch("page.toolTitle"),
      description: tMatch("page.toolDescription"),
      live: true,
    },
    {
      slug: "check-my-plan",
      icon: "✅",
      title: tCheckPlan("toolTitle"),
      description: tCheckPlan("toolDescription"),
      live: true,
    },
    {
      slug: "packing-list",
      icon: "🧳",
      title:
        locale === "it"
          ? "Generatore Lista Bagaglio"
          : locale === "es"
            ? "Generador de Lista de Equipaje"
            : "Packing List Generator",
      description:
        locale === "it"
          ? "Lista personalizzata con AI in base a destinazione, clima e attività."
          : locale === "es"
            ? "Lista personalizada con AI según destino, clima y actividades."
            : "AI-personalized list based on destination, weather, and activities.",
      live: true,
    },
    {
      slug: "visa-checker",
      icon: "🛂",
      title:
        locale === "it"
          ? "Verifica Requisiti Visto"
          : locale === "es"
            ? "Verificador de Visa"
            : "Visa Requirements Checker",
      description:
        locale === "it"
          ? "Scopri in pochi secondi se ti serve un visto."
          : locale === "es"
            ? "Descubre en segundos si necesitas visa."
            : "Find out in seconds whether you need a visa.",
      live: true,
    },
  ];

  // Visible breadcrumb nav already renders below (named in the page's language);
  // this is the machine-readable twin. No FAQPage here on purpose — the page
  // has no visible FAQ, and FAQ markup without matching content is a violation.
  const schemaPrefix = locale === "en" ? "" : `/${locale}`;
  const breadcrumbItems = [
    { name: "MonkeyTravel", url: `https://monkeytravel.app${schemaPrefix}` },
    { name: "Travel Tools", url: `https://monkeytravel.app${schemaPrefix}/tools` },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <script
        {...jsonLdScriptProps([
          generateBreadcrumbSchema(breadcrumbItems),
          generateWebPageSchema({
            name: breadcrumbItems[breadcrumbItems.length - 1].name,
            url: breadcrumbItems[breadcrumbItems.length - 1].url,
            dateModified: CONTENT_UPDATED,
          }),
        ])}
      />
      <Navbar />
      <main className="flex-1 max-w-5xl mx-auto px-4 below-navbar pb-12 sm:pb-16 w-full">
        <nav className="text-sm text-slate-500 mb-6" aria-label={tA11y("breadcrumb")}>
          <Link href="/" className="hover:text-slate-700">
            {tCrumbs("home")}
          </Link>
          <span className="mx-2">/</span>
          <span className="text-slate-900">{t("breadcrumb")}</span>
        </nav>

        <h1 className="text-3xl sm:text-5xl font-bold text-slate-900 mb-3 tracking-tight">
          {t("title")}
        </h1>
        <p className="text-lg text-slate-600 mb-10 max-w-2xl">{t("subtitle")}</p>

        <div className="grid sm:grid-cols-2 gap-4 sm:gap-6">
          {tools.map((tool) => {
            const card = (
              <div
                className={`group relative rounded-2xl border p-6 sm:p-8 transition-all ${
                  tool.live
                    ? "border-slate-200 hover:border-[var(--primary)] hover:shadow-lg bg-white"
                    : "border-slate-200 bg-slate-50 opacity-75"
                }`}
              >
                <div className="text-4xl mb-4">{tool.icon}</div>
                <h2 className="text-xl font-semibold text-slate-900 mb-2">
                  {tool.title}
                </h2>
                <p className="text-slate-600 text-sm mb-4">{tool.description}</p>
                {tool.live ? (
                  <span className="inline-flex items-center gap-1 text-sm font-medium text-[var(--foreground)]">
                    {locale === "it" ? "Provalo →" : locale === "es" ? "Pruébalo →" : "Try it →"}
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-1 text-xs font-medium bg-slate-200 text-slate-700 rounded-full">
                    {t("comingSoon")}
                  </span>
                )}
              </div>
            );
            return tool.live ? (
              <Link
                key={tool.slug}
                href={tool.href ?? `/tools/${tool.slug}`}
                className="block"
              >
                {card}
              </Link>
            ) : (
              <div key={tool.slug}>{card}</div>
            );
          })}
        </div>

        <PassportLinks
          locale={locale}
          title={tPassport("byPassport")}
          className="mt-12 border-t border-slate-200 pt-8"
        />
      </main>
      <Footer />
    </div>
  );
}
