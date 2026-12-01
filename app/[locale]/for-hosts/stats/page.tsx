import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import { Link } from "@/lib/i18n/routing";
import { HOST_KEY, hostTag } from "@/lib/hosts/host-key";
import { hostCounts } from "@/lib/hosts/host-stats";
import { logFunnelEventServer } from "@/lib/analytics/funnel-events";

/** Read fresh for each host who opens it: the counts change through the day. */
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const CTA =
  "inline-flex min-h-[48px] items-center justify-center rounded-full bg-[var(--primary)] px-7 text-base font-semibold text-white hover:opacity-90";

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "hosts.stats" });
  // A host's own page: never in search, and its address (which holds their key) never sent on as a referrer.
  return { title: t("metaTitle"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/**
 * A host's private stats: how many guests opened their link and started a plan from it in the last 30 days. The key in
 * the address is the host's own (made on the hosts page); the counts go by its tag, which the guests' link carries.
 */
export default async function HostStatsPage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const t = await getTranslations("hosts.stats");
  const raw = Array.isArray(query.k) ? query.k[0] : query.k;
  const key = typeof raw === "string" && HOST_KEY.test(raw) ? raw : null;
  const tag = key ? await hostTag(key) : null;
  const counts = tag ? await hostCounts(tag) : null;
  if (tag) {
    const session = (await cookies()).get("mt_session_id")?.value ?? null;
    void logFunnelEventServer({ event_type: "host_stats_opened", session_id: session, metadata: { host: tag } });
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)]">
      <Navbar />
      <main className="flex-1">
        <section className="mx-auto max-w-2xl px-4 pb-20 pt-28 sm:px-6 sm:pt-32">
          {tag ? (
            <>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">{t("title")}</h1>
              <p className="mt-3 text-lg text-slate-600">{t("period")}</p>
              {counts ? (
                <dl className="mt-8 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-3xl border border-slate-200 bg-white p-6">
                    <dt className="text-sm font-medium text-slate-600">{t("opened")}</dt>
                    <dd className="mt-2 text-5xl font-bold text-slate-900">{counts.opened}</dd>
                  </div>
                  <div className="rounded-3xl border border-slate-200 bg-white p-6">
                    <dt className="text-sm font-medium text-slate-600">{t("started")}</dt>
                    <dd className="mt-2 text-5xl font-bold text-slate-900">{counts.started}</dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-8 text-lg text-slate-700">{t("unavailable")}</p>
              )}
              <p className="mt-8 text-sm leading-relaxed text-slate-600">{t("note")}</p>
            </>
          ) : (
            <>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">{t("missingTitle")}</h1>
              <p className="mt-5 text-lg leading-relaxed text-slate-700">{t("missingBody")}</p>
            </>
          )}
          <div className="mt-10">
            <Link href="/for-hosts" className={CTA}>
              {t("again")}
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
