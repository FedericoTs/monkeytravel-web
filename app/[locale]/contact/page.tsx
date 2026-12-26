import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import ContactForm from "@/components/contact/ContactForm";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { buildAlternates } from "@/lib/seo/canonical";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "contact.meta" });
  return {
    title: t("title"),
    description: t("description"),
    alternates: buildAlternates("/contact", { locale }),
    robots: { index: true, follow: true },
  };
}

export default async function ContactPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("contact");

  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)]">
      {/* Navbar and Footer, so the form isn't a dead end with only the browser's
          back button as a way out. */}
      <Navbar />
      <main className="flex-1">
        <section className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 below-navbar pb-16">
          <div className="text-center mb-10">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--foreground-muted)] mb-3">
              {t("hero.eyebrow")}
            </p>
            <h1 className="text-4xl sm:text-5xl font-bold text-slate-900 tracking-tight mb-4">
              {t("hero.title")}
            </h1>
            <p className="text-lg text-slate-600 leading-relaxed">{t("hero.subtitle")}</p>
          </div>

          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 shadow-sm">
            <ContactForm />
          </div>

          <p className="mt-8 text-center text-sm text-slate-500">
            {t("directEmail.label")}{" "}
            <a
              href={`mailto:${t("directEmail.address")}`}
              className="font-medium text-[var(--foreground)] underline decoration-[var(--primary)] underline-offset-2 hover:decoration-2"
            >
              {t("directEmail.address")}
            </a>
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
}
