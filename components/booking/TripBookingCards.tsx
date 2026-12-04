"use client";

/**
 * The trip's flights and stays as two cards, after the plan: where to fly and
 * on which days, where to sleep each night, who is coming, and when the plan's
 * first day starts and last day ends, with each partner's search filled in.
 * Every button goes through /api/go, which counts it (lib/booking/go.ts).
 */
import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ItineraryDay } from "@/types";
import type { ChildAgeBand, ChosenTripIntent } from "@/lib/wizard/answers";
import { goHref, type GoLink, type GoPartner, type GoSurface } from "@/lib/booking/go";
import type { Party, UiLanguage } from "@/lib/booking/partner-urls";
import { flightLegs, isAhead, planTimes, tripParty, tripStays, type FlightLeg, type StayLeg } from "@/lib/booking/trip-cards";

const PARTNER_NAME: Record<GoPartner, string> = { google_flights: "Google Flights", booking: "Booking.com", airbnb: "Airbnb" };

type T = (key: string, values?: Record<string, string | number>) => string;

/** A place as the card names it: "Lisbon, Portugal" reads as Lisbon. */
const shortName = (place: string) => place.split(",")[0].trim() || place;

function dayLabel(iso: string, locale: string): string {
  const intl = locale === "pt" ? "pt-BR" : locale;
  return new Intl.DateTimeFormat(intl, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

function partyLine(party: Party, t: T): string {
  const babies = party.kids.filter((kid) => kid === "under3").length;
  const children = party.kids.length - babies;
  return [
    t("bookingCards.adults", { count: party.adults }),
    ...(children ? [t("bookingCards.children", { count: children })] : []),
    ...(babies ? [t("bookingCards.babies", { count: babies })] : []),
  ].join(" · ");
}

function timesLine({ starts, ends }: { starts?: string; ends?: string }, t: T): string | null {
  if (starts && ends) return t("bookingCards.planTimes", { start: starts, end: ends });
  if (starts) return t("bookingCards.planStarts", { start: starts });
  if (ends) return t("bookingCards.planEnds", { end: ends });
  return null;
}

function PartnerButton({ link, label, solid }: { link: GoLink; label: string; solid: boolean }) {
  return (
    <a
      href={goHref(link)}
      target="_blank"
      rel="nofollow noopener"
      aria-label={label}
      className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 ${
        solid
          ? "bg-[var(--navy)] text-white hover:bg-[var(--navy-light)]"
          : "border border-[var(--navy)] text-[var(--navy)] hover:bg-[var(--background-warm)]"
      }`}
    >
      {PARTNER_NAME[link.partner]}
      <span aria-hidden="true">↗</span>
    </a>
  );
}

function PlaneIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
      <path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
    </svg>
  );
}

function BedIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
      <path d="M7 13c1.66 0 3-1.34 3-3S8.66 7 7 7s-3 1.34-3 3 1.34 3 3 3zm12-6h-8v7H3V5H1v15h2v-3h18v3h2v-9c0-2.21-1.79-4-4-4z" />
    </svg>
  );
}

interface CardsProps {
  /** The plan's days: their dates and, on a route, their cities. */
  days: ItineraryDay[];
  /** The trip's place, for days that name no city. */
  destination: string;
  tripIntent?: ChosenTripIntent;
  childrenAges?: ChildAgeBand[];
  surface: GoSurface;
  /** The saved trip, when the cards are on one. */
  tripId?: string;
  className?: string;
}

export default function TripBookingCards({ days, destination, tripIntent, childrenAges, surface, tripId, className = "" }: CardsProps) {
  const t = useTranslations("trips") as unknown as T;
  const locale = useLocale();
  const titleId = useId();
  if (!isAhead(days, new Date().toISOString().slice(0, 10))) return null;
  const flights = flightLegs(days, destination);
  const stays = tripStays(days, destination);
  if (!flights.length && !stays.length) return null;

  const party = tripParty(tripIntent, childrenAges);
  const base = {
    ...(party ? { party } : {}),
    language: locale as UiLanguage,
    surface,
    ...(tripId ? { tripId } : {}),
  };
  const people = party ? partyLine(party, t) : null;

  return (
    <section aria-labelledby={titleId} className={`mb-8 ${className}`}>
      <h3 id={titleId} className="mb-4 text-lg font-semibold text-[var(--foreground)]">
        {t("wizard.result.bookYourTravel")}
      </h3>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {flights.length > 0 && (
          <FlightCard legs={flights} base={base} people={people} times={timesLine(planTimes(days), t)} t={t} locale={locale} />
        )}
        {stays.length > 0 && <StayCard stays={stays} base={base} people={people} t={t} locale={locale} />}
      </div>
      <p className="mt-3 text-sm text-[var(--foreground-muted)]">{t("bookingCards.note")}</p>
    </section>
  );
}

type Base = Pick<GoLink, "party" | "language" | "surface" | "tripId">;

/** The flights, as a boarding pass: where and when above the tear, who and the search below it. */
function FlightCard({ legs, base, people, times, t, locale }: { legs: FlightLeg[]; base: Base; people: string | null; times: string | null; t: T; locale: string }) {
  const round = legs.length === 1 && legs[0].kind === "round" ? legs[0] : null;
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} className="relative rounded-3xl border border-slate-200 bg-[var(--background-alt)]">
      <div className="p-5">
        <h4 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground-muted)]">
          <span className="text-[var(--primary)]">
            <PlaneIcon />
          </span>
          {t("bookingCards.flights")}
        </h4>
        {round ? (
          <div className="mt-3">
            <p className="text-2xl font-bold tracking-tight text-[var(--foreground)]">{shortName(round.city)}</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-[var(--foreground-muted)]">{t("bookingCards.out")}</dt>
                <dd className="font-semibold text-[var(--foreground)]">{dayLabel(round.date, locale)}</dd>
              </div>
              <div>
                <dt className="text-[var(--foreground-muted)]">{t("bookingCards.back")}</dt>
                <dd className="font-semibold text-[var(--foreground)]">{dayLabel(round.back ?? round.date, locale)}</dd>
              </div>
            </dl>
          </div>
        ) : (
          <ul className="mt-3 space-y-4">
            {legs.map((leg) => (
              <li key={leg.kind} className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-[var(--foreground)]">
                    {t(leg.kind === "home" ? "bookingCards.homeFrom" : "bookingCards.to", { city: shortName(leg.city) })}
                  </p>
                  <p className="text-sm text-[var(--foreground-muted)]">{dayLabel(leg.date, locale)}</p>
                </div>
                <PartnerButton
                  link={{ ...base, partner: "google_flights", place: leg.city, start: leg.date, ...(leg.kind === "home" ? { from: true } : {}) }}
                  label={t(leg.kind === "home" ? "bookingCards.flightHomeAria" : "bookingCards.flightAria", { city: shortName(leg.city), partner: PARTNER_NAME.google_flights })}
                  solid
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* The tear: a dashed rule between two notches the page's colour shows through. */}
      <div aria-hidden="true" className="relative h-px border-t border-dashed border-slate-300">
        <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full border border-slate-200 bg-[var(--background)] [clip-path:inset(0_0_0_50%)]" />
        <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full border border-slate-200 bg-[var(--background)] [clip-path:inset(0_50%_0_0)]" />
      </div>
      <div className="space-y-1 p-5 text-sm text-[var(--foreground-muted)]">
        {people && <p className="font-medium text-[var(--foreground)]">{people}</p>}
        {times && <p>{times}</p>}
        {round && (
          <div className="pt-3">
            <PartnerButton
              link={{ ...base, partner: "google_flights", place: round.city, start: round.date, end: round.back }}
              label={t("bookingCards.flightAria", { city: shortName(round.city), partner: PARTNER_NAME.google_flights })}
              solid
            />
          </div>
        )}
      </div>
    </article>
  );
}

/** The stays: each city's nights, its days, and its searches. */
function StayCard({ stays, base, people, t, locale }: { stays: StayLeg[]; base: Base; people: string | null; t: T; locale: string }) {
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} className="rounded-3xl border border-slate-200 bg-[var(--background-alt)] p-5">
      <h4 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground-muted)]">
        <span className="text-[var(--primary)]">
          <BedIcon />
        </span>
        {t("bookingCards.stays")}
      </h4>
      <ul className="mt-3 divide-y divide-slate-200">
        {stays.map((stay) => {
          const city = shortName(stay.city);
          const link = { ...base, place: stay.city, start: stay.checkin, end: stay.checkout };
          return (
            <li key={`${stay.city}-${stay.checkin}`} className="py-4 first:pt-0 last:pb-0">
              <p className="text-sm font-semibold text-[var(--foreground)]">{city}</p>
              <p className="text-2xl font-bold tracking-tight text-[var(--foreground)]">{t("bookingCards.nights", { count: stay.nights })}</p>
              <p className="text-sm text-[var(--foreground-muted)]">
                {dayLabel(stay.checkin, locale)} – {dayLabel(stay.checkout, locale)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <PartnerButton link={{ ...link, partner: "booking" }} label={t("bookingCards.stayAria", { city, partner: PARTNER_NAME.booking })} solid />
                <PartnerButton link={{ ...link, partner: "airbnb" }} label={t("bookingCards.stayAria", { city, partner: PARTNER_NAME.airbnb })} solid={false} />
              </div>
            </li>
          );
        })}
      </ul>
      {people && <p className="mt-4 text-sm font-medium text-[var(--foreground)]">{people}</p>}
    </article>
  );
}
