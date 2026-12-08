import type { Metadata } from "next";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import ActivityCard from "@/components/ActivityCard";
import { DayRouteLink } from "@/components/trip/DayRouteLink";
import SendDayToGroup from "@/components/trip/SendDayToGroup";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { siblingDayKey, tripDayDate, tripDayNumber, verifyDayLink } from "@/lib/trips/day-link";
import type { Activity } from "@/types";
import { isNoRow } from "@/lib/supabase/no-row";
import { withCurrentClosingNotes } from "@/lib/ai/known-closings";
import { getTripDestination } from "@/lib/trips/destination";

/**
 * One day of a trip, read-only and without sign-in, opened from the in-trip
 * digest email. The signed link (lib/trips/day-link.ts) is the only access
 * check, and only that day's activities reach the page. Never indexed; it
 * sends no Referer, so the key in its URL does not leak to linked sites.
 * The owner's "send to the group" link also carries a send key, which adds
 * the panel that sends the day to the group chat.
 */
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ locale: string; tripId: string; date: string }>;
  searchParams: Promise<{ k?: string | string[]; s?: string | string[] }>;
}

/** Activities listed in the group message; the rest become "+N more". */
const MESSAGE_ACTIVITIES = 6;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.tripDayPage" });
  return {
    // The root layout's title template appends the site name.
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** The most days the page links to: no trip in the planner is longer. */
const MAX_DAY_LINKS = 31;

interface TripDay {
  destination: string;
  dayNumber: number;
  /** The trip's first date, and how many days it has, from its dates. */
  startDate: string;
  totalDays: number;
  title: string;
  activities: Activity[];
  currency?: string;
}

async function loadTripDay(tripId: string, date: string): Promise<TripDay | null> {
  const { data, error } = await createAdminClient()
    .from("trips")
    .select("title, start_date, end_date, itinerary, budget, trip_meta")
    .eq("id", tripId.toLowerCase())
    .is("deleted_at", null)
    .maybeSingle();
  if (error && !isNoRow(error)) throw error;
  if (!data) return null;

  const dayNumber = tripDayNumber(data.start_date, data.end_date, date);
  if (dayNumber === null) return null;
  const stored: unknown[] = Array.isArray(data.itinerary) ? data.itinerary : [];
  // Each day with the stops it can show, and the closures the trip's dates meet, from the list as it is now, not as
  // it was when the trip was saved.
  const days = withCurrentClosingNotes(
    stored
      .filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
      .map((d) => ({
        day_number: d.day_number,
        title: d.title,
        date: typeof d.date === "string" ? d.date : undefined,
        city: typeof d.city === "string" ? d.city : undefined,
        activities: (Array.isArray(d.activities) ? (d.activities as unknown[]) : []).filter(
          (a): a is Activity => !!a && typeof a === "object" && typeof (a as { name?: unknown }).name === "string",
        ),
      })),
    getTripDestination(data),
  );
  const day = days.find((d) => Number(d.day_number) === dayNumber);
  const currency = (data.budget as { currency?: unknown } | null)?.currency;
  return {
    destination: (data.title ?? "").replace(/\s+Trip\s*$/i, "").trim(),
    dayNumber,
    startDate: String(data.start_date).slice(0, 10),
    totalDays: tripDayNumber(data.start_date, data.end_date, (data.end_date ?? data.start_date).slice(0, 10)) ?? dayNumber,
    title: typeof day?.title === "string" ? day.title.trim() : "",
    activities: day?.activities ?? [],
    currency: typeof currency === "string" ? currency : undefined,
  };
}

function Notice({ title, body, href, cta }: { title: string; body: string; href: string; cta: string }) {
  return (
    <main className="min-h-screen min-h-dvh bg-[var(--background)] flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-2xl font-bold text-[var(--foreground)] mb-2">{title}</h1>
        <p className="text-[var(--foreground-muted)] mb-8">{body}</p>
        <a
          href={href}
          className="inline-flex items-center justify-center px-6 py-3 bg-[var(--primary)] text-white rounded-xl font-medium hover:bg-[var(--primary)]/90 transition-colors"
        >
          {cta}
        </a>
      </div>
    </main>
  );
}

export default async function TripDayPage({ params, searchParams }: PageProps) {
  const { locale, tripId, date } = await params;
  const { k, s } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("common.tripDayPage");
  const prefix = locale === "en" ? "" : `/${locale}`;

  const check = verifyDayLink(tripId, date, typeof k === "string" ? k : null);
  const day = check.ok ? await loadTripDay(tripId, date) : null;
  if (!day) {
    return (
      <Notice
        title={check.ok ? t("unavailableTitle") : t("expiredTitle")}
        body={check.ok ? t("unavailableBody") : t("expiredBody")}
        href={`${prefix}/auth/login?redirect=${encodeURIComponent("/trips")}`}
        cta={t("signIn")}
      />
    );
  }

  // Signed-in visitors go straight to the trip; the trip page decides access.
  const tripPath = `/trips/${tripId.toLowerCase()}`;
  const { data: auth } = await (await createClient()).auth.getUser();
  const editHref = auth.user ? `${prefix}${tripPath}` : `${prefix}/auth/login?redirect=${encodeURIComponent(tripPath)}`;
  // On a trip of several days the other days are a tap away, read-only like this one, and only for as long as the
  // link that opened this page: going from day to day never makes a link last longer.
  const total = day.totalDays >= 2 ? day.totalDays : null;
  const viewKey = typeof k === "string" ? k : "";
  const tripDays = total
    ? Array.from({ length: Math.min(total, MAX_DAY_LINKS) }, (_, i) => {
        const other = tripDayDate(day.startDate, i + 1);
        const key = other && other !== date ? siblingDayKey(tripId, other, viewKey) : null;
        return {
          day: i + 1,
          current: other === date,
          href: key ? `${prefix}/day/${tripId.toLowerCase()}/${other}?k=${encodeURIComponent(key)}` : null,
        };
      })
    : [];
  const format = await getFormatter();
  const when = format.dateTime(new Date(`${date}T00:00:00Z`), {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

  // The send panel: only with a valid send key and a plan to send.
  const sendKey = typeof s === "string" ? s : null;
  const canSend =
    !!sendKey && day.activities.length > 0 && verifyDayLink(tripId, date, sendKey, undefined, "send").ok;
  let messagePrefix = "";
  if (canSend) {
    const shortDate = format.dateTime(new Date(`${date}T00:00:00Z`), {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
    const heading = day.destination
      ? t("send.messageHeading", { destination: day.destination, day: day.dayNumber, date: shortDate })
      : `${t("heading", { day: day.dayNumber })} (${shortDate})`;
    const lines = day.activities
      .slice(0, MESSAGE_ACTIVITIES)
      .map((a) => (a.start_time?.trim() ? `${a.start_time.trim()} · ${a.name.trim()}` : a.name.trim()));
    if (day.activities.length > MESSAGE_ACTIVITIES) {
      lines.push(t("send.messageMore", { count: day.activities.length - MESSAGE_ACTIVITIES }));
    }
    messagePrefix = [day.title ? `${heading} · ${day.title}` : heading, ...lines, "", `${t("send.messageLink")} `].join("\n");
  }

  return (
    <main className="min-h-screen min-h-dvh bg-[var(--background)] px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-2xl">
        {day.destination ? (
          <p className="text-sm font-medium text-[var(--foreground-muted)]">{day.destination}</p>
        ) : null}
        <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-[var(--foreground)]">
          {total ? t("headingOf", { day: day.dayNumber, total }) : t("heading", { day: day.dayNumber })}
        </h1>
        <p className="mt-1 text-[var(--foreground-muted)]">{day.title ? `${when} · ${day.title}` : when}</p>
        {tripDays.length > 0 ? (
          <nav aria-label={t("days")} className="mt-3 flex flex-wrap gap-2">
            {tripDays.map((d) =>
              d.current ? (
                <span
                  key={d.day}
                  aria-current="page"
                  className="inline-flex min-h-11 items-center rounded-full bg-[var(--foreground)] px-4 text-sm font-medium text-white"
                >
                  {t("heading", { day: d.day })}
                </span>
              ) : d.href ? (
                <a
                  key={d.day}
                  href={d.href}
                  className="inline-flex min-h-[44px] items-center rounded-full border border-slate-300 bg-white px-4 text-sm font-medium text-[var(--foreground)] hover:border-slate-400"
                >
                  {t("heading", { day: d.day })}
                </a>
              ) : null,
            )}
          </nav>
        ) : null}
        <DayRouteLink activities={day.activities} surface="day" className="mt-1" />

        {canSend && sendKey ? (
          <SendDayToGroup
            tripId={tripId.toLowerCase()}
            date={date}
            dayNumber={day.dayNumber}
            sendKey={sendKey}
            messagePrefix={messagePrefix}
            labels={{
              title: t("send.title"),
              body: t("send.body"),
              cta: t("send.cta"),
              sending: t("send.sending"),
              whatsapp: t("send.whatsapp"),
              share: t("send.share"),
              copy: t("send.copy"),
              copied: t("send.copied"),
              error: t("send.error"),
            }}
          />
        ) : null}

        {day.activities.length > 0 ? (
          <div className="mt-6 space-y-3">
            {day.activities.map((activity, index) => (
              <ActivityCard
                key={activity.id ?? index}
                activity={activity}
                index={index}
                currency={day.currency}
                showGallery={false}
                disableAutoFetch
              />
            ))}
          </div>
        ) : (
          <p className="mt-6 rounded-xl border border-slate-200 bg-white p-5 text-[var(--foreground-muted)]">
            {t("empty")}
          </p>
        )}

        <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 text-center">
          <p className="text-sm text-[var(--foreground-muted)]">{t("readOnly")}</p>
          <a
            href={editHref}
            className="mt-3 inline-flex items-center justify-center px-6 py-3 bg-[var(--primary)] text-white rounded-xl font-medium hover:bg-[var(--primary)]/90 transition-colors"
          >
            {auth.user ? t("openTrip") : t("signInToEdit")}
          </a>
        </div>
      </div>
    </main>
  );
}
