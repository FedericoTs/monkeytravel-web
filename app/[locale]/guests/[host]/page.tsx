import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import { plannerPath, readGuestLink } from "@/lib/hosts/guest-link";
import { readHostTag } from "@/lib/hosts/host-key";
import GuestLinkPing, { PlanMyStayLink } from "@/components/hosts/GuestLinkPing";
import { Link } from "@/lib/i18n/routing";
import { ogImages } from "@/lib/seo/og-image";

// What the page shows is in the link's own words, which differ for every host,
// and so does the name in its address: there is no list of hosts to build from.
export const dynamic = "force-dynamic";
export const dynamicParams = true;

interface PageProps {
  params: Promise<{ locale: string; host: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const t = await getTranslations({ locale, namespace: "hosts.guest" });
  const link = readGuestLink(query);
  const title = link ? t("metaTitle", { place: link.place, city: link.city }) : t("missingTitle");
  const description = link ? t("metaDescription", { place: link.place, city: link.city }) : t("missingBody");
  return {
    title,
    description,
    // One host's page for their own guests: not a page to find by searching.
    robots: { index: false, follow: false },
    openGraph: { siteName: "MonkeyTravel", title, description, type: "website", images: ogImages(title) },
  };
}

const CTA =
  "inline-flex min-h-[52px] items-center justify-center rounded-full bg-[var(--primary)] px-8 text-lg font-semibold text-white hover:opacity-90";

/**
 * Where a host's link brings their guest: whose place it is, what the host
 * recommends, and one way on, to the planner with all of it filled in. The
 * address before the "?" names the host, which is how their guests are counted.
 */
export default async function GuestPage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const t = await getTranslations("hosts.guest");
  const link = readGuestLink(query);
  // The host's count goes by the link's tag; a link made before tags counts nothing.
  const tag = link ? readHostTag(query.h) : null;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)]">
      <Navbar />
      <main className="flex-1">
        <section className="mx-auto max-w-2xl px-4 pb-20 pt-28 sm:px-6 sm:pt-32">
          {link ? (
            <>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">{t("title", { city: link.city })}</h1>
              <p className="mt-5 text-lg leading-relaxed text-slate-700">{t("lead", { place: link.place })}</p>

              {link.tips.length > 0 && (
                <div className="mt-8 rounded-3xl border border-slate-200 bg-white p-6 sm:p-8">
                  <h2 className="text-2xl font-semibold text-slate-900">{t("tipsTitle", { place: link.place })}</h2>
                  <ul className="mt-4 space-y-2.5">
                    {link.tips.map((tip) => (
                      <li key={tip} className="flex gap-3 text-lg text-slate-900">
                        <span aria-hidden="true" className="mt-[0.6em] h-2 w-2 shrink-0 rounded-full bg-[var(--primary)]" />
                        {tip}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-5 text-sm leading-relaxed text-slate-600">{t("tipsNote")}</p>
                </div>
              )}

              <div className="mt-8">
                {tag && <GuestLinkPing tag={tag} />}
                <PlanMyStayLink href={plannerPath(link)} tag={tag} className={CTA}>
                  {t("cta")}
                </PlanMyStayLink>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">{t("ctaNote")}</p>
              </div>

              <p className="mt-14 border-t border-slate-200 pt-6 text-sm leading-relaxed text-slate-600">
                {t("hostToo")}{" "}
                <Link href="/for-hosts" className="font-medium text-slate-900 underline underline-offset-2">
                  {t("hostTooLink")}
                </Link>
              </p>
            </>
          ) : (
            <>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">{t("missingTitle")}</h1>
              <p className="mt-5 text-lg leading-relaxed text-slate-700">{t("missingBody")}</p>
              <div className="mt-8">
                <Link href="/trips/new" className={CTA}>
                  {t("missingCta")}
                </Link>
              </div>
            </>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
