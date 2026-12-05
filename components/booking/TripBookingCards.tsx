"use client";

/**
 * The trip's flights, stays and rides between cities as cards, after the plan:
 * where to fly and on which days, the airports near each city flown to or home
 * from, where to sleep each night, how to get from one city to the next, who is
 * coming, and when the plan's first day starts and last day ends, with each
 * partner's search filled in. Every button goes through /api/go, which counts
 * it (lib/booking/go.ts).
 */
import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ItineraryDay } from "@/types";
import type { ChildAgeBand, ChosenTripIntent } from "@/lib/wizard/answers";
import { goHref, type GoLink, type GoPartner, type GoSurface } from "@/lib/booking/go";
import type { Party, UiLanguage } from "@/lib/booking/partner-urls";
import {
  airportKey,
  flightLegs,
  hasBookingCards,
  planTimes,
  rideLegs,
  tripParty,
  tripStays,
  type FlightLeg,
  type NearAirport,
  type RideLeg,
  type StayLeg,
} from "@/lib/booking/trip-cards";

const PARTNER_NAME: Record<GoPartner, string> = {
  google_flights: "Google Flights",
  booking: "Booking.com",
  airbnb: "Airbnb",
  google_maps: "Google Maps",
};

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

/** "3 h 30 min", "45 min". */
function rideTime(minutes: number): string {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return hours && rest ? `${hours} h ${rest} min` : hours ? `${hours} h` : `${rest} min`;
}

/** How the plan estimated a ride: "Train, about 3 h". */
function rideEstimate(ride: RideLeg, t: T): string | null {
  if (!ride.mode) return null;
  const mode = t(`bookingCards.mode.${ride.mode}`);
  return ride.minutes ? t("bookingCards.about", { mode, time: rideTime(ride.minutes) }) : mode;
}

function PartnerButton({ link, label, solid, text }: { link: GoLink; label: string; solid: boolean; text?: string }) {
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
      {text ?? PARTNER_NAME[link.partner]}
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

function TrainIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
      <path d="M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2.23l2-2H14l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-7H6V6h5v4zm2 0V6h5v4h-5zm3.5 7c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z" />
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
  /** The airports near the cities flown to and home from, by airportKey(city), as the page found them on the server (lib/booking/airports.ts). */
  airports?: Record<string, NearAirport[]>;
  /** The section's classes; by default, the space below it in a page. */
  className?: string;
}

export default function TripBookingCards({ days, destination, tripIntent, childrenAges, surface, tripId, airports, className = "mb-8" }: CardsProps) {
  const t = useTranslations("trips") as unknown as T;
  const locale = useLocale();
  const titleId = useId();
  if (!hasBookingCards(days, destination, new Date().toISOString().slice(0, 10))) return null;
  const flights = flightLegs(days, destination);
  const stays = tripStays(days, destination);
  const rides = rideLegs(days, destination);

  const party = tripParty(tripIntent, childrenAges);
  const base = {
    ...(party ? { party } : {}),
    language: locale as UiLanguage,
    surface,
    ...(tripId ? { tripId } : {}),
  };
  const people = party ? partyLine(party, t) : null;

  return (
    <section aria-labelledby={titleId} className={className}>
      <h3 id={titleId} className="mb-4 text-lg font-semibold text-[var(--foreground)]">
        {t("wizard.result.bookYourTravel")}
      </h3>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {/* Getting there and between the cities stack beside the stays; a phone shows the stays second. */}
        {(flights.length > 0 || rides.length > 0) && (
          <div className="contents md:flex md:flex-col md:gap-4">
            {flights.length > 0 && (
              <FlightCard
                legs={flights}
                airports={airports}
                base={base}
                people={people}
                times={timesLine(planTimes(days), t)}
                t={t}
                locale={locale}
              />
            )}
            {rides.length > 0 && <RideCard rides={rides} base={base} t={t} locale={locale} />}
          </div>
        )}
        {stays.length > 0 && <StayCard stays={stays} base={base} people={people} t={t} locale={locale} />}
      </div>
      <p className="mt-3 text-sm text-[var(--foreground-muted)]">{t("bookingCards.note")}</p>
    </section>
  );
}

type Base = Pick<GoLink, "party" | "language" | "surface" | "tripId">;

/**
 * The airports near a city, nearest first: each code, its name, and how far it is from the plan's stops there.
 * A large one is a flight search of its own; a smaller field is only named, as a search may not know its code.
 */
function NearAirports({
  near,
  searchOf,
  t,
  locale,
}: {
  near?: NearAirport[];
  /** The flight search to or from one of them, and its name for a screen reader. */
  searchOf: (airport: NearAirport) => { link: GoLink; label: string };
  t: T;
  locale: string;
}) {
  const labelId = useId();
  if (!near?.length) return null;
  const km = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : locale);
  const row = (airport: NearAirport) => (
    <>
      <span className="w-9 shrink-0 font-bold tracking-wide text-[var(--foreground)]">{airport.code}</span>
      <span title={airport.name} className="min-w-0 truncate text-[var(--foreground-muted)]">
        {airport.name}
      </span>
      <span className="ml-auto shrink-0 tabular-nums text-[var(--foreground-muted)]">{km.format(airport.km)} km</span>
    </>
  );
  return (
    <div className="mt-3">
      <p id={labelId} className="text-xs text-[var(--foreground-muted)]">
        {t("bookingCards.airports")}
      </p>
      <ul aria-labelledby={labelId} className="mt-1 space-y-0.5 text-sm">
        {near.map((airport) => {
          if (!airport.large) {
            return (
              <li key={airport.code} className="flex items-baseline gap-2">
                {row(airport)}
              </li>
            );
          }
          const { link, label } = searchOf(airport);
          return (
            <li key={airport.code}>
              <a
                href={goHref(link)}
                target="_blank"
                rel="nofollow noopener"
                aria-label={label}
                className="-mx-2 flex items-baseline gap-2 rounded-lg px-2 py-0.5 transition-colors hover:bg-[var(--background-warm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] pointer-coarse:min-h-[44px] pointer-coarse:items-center"
              >
                {row(airport)}
                <span aria-hidden="true" className="shrink-0 text-[var(--navy)]">
                  ↗
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The flights, as a boarding pass: where and when above the tear, who and the search below it. */
function FlightCard({
  legs,
  airports,
  base,
  people,
  times,
  t,
  locale,
}: {
  legs: FlightLeg[];
  airports?: Record<string, NearAirport[]>;
  base: Base;
  people: string | null;
  times: string | null;
  t: T;
  locale: string;
}) {
  const round = legs.length === 1 && legs[0].kind === "round" ? legs[0] : null;
  const near = (city: string) => airports?.[airportKey(city)];
  /** A leg's search on Google Flights: to its city, or with an airport's code to that airport (from it, home). */
  const flightLink = (leg: FlightLeg, airport?: string): GoLink => ({
    ...base,
    partner: "google_flights",
    place: leg.city,
    ...(airport ? { airport } : {}),
    start: leg.date,
    ...(leg.kind === "home" ? { from: true } : leg.kind === "round" ? { end: leg.back } : {}),
  });
  const flightLabel = (leg: FlightLeg, place: string) =>
    t(leg.kind === "home" ? "bookingCards.flightHomeAria" : "bookingCards.flightAria", { city: place, partner: PARTNER_NAME.google_flights });
  const searchesOf = (leg: FlightLeg) => (airport: NearAirport) => ({
    link: flightLink(leg, airport.code),
    label: flightLabel(leg, `${airport.name} (${airport.code})`),
  });
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} className="relative order-1 rounded-3xl border border-slate-200 bg-[var(--background-alt)]">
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
            <NearAirports near={near(round.city)} searchOf={searchesOf(round)} t={t} locale={locale} />
          </div>
        ) : (
          <ul className="mt-3 space-y-4">
            {legs.map((leg) => (
              <li key={leg.kind}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[var(--foreground)]">
                      {t(leg.kind === "home" ? "bookingCards.homeFrom" : "bookingCards.to", { city: shortName(leg.city) })}
                    </p>
                    <p className="text-sm text-[var(--foreground-muted)]">{dayLabel(leg.date, locale)}</p>
                  </div>
                  <PartnerButton link={flightLink(leg)} label={flightLabel(leg, shortName(leg.city))} solid />
                </div>
                <NearAirports near={near(leg.city)} searchOf={searchesOf(leg)} t={t} locale={locale} />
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
            <PartnerButton link={flightLink(round)} label={flightLabel(round, shortName(round.city))} solid />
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
    <article aria-labelledby={titleId} className="order-2 rounded-3xl border border-slate-200 bg-[var(--background-alt)] p-5">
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

/**
 * The rides between the route's cities: each hop's day and the plan's estimate,
 * with the trains and buses on Google Maps, and the flights when the plan flies it.
 */
function RideCard({ rides, base, t, locale }: { rides: RideLeg[]; base: Base; t: T; locale: string }) {
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} className="order-3 rounded-3xl border border-slate-200 bg-[var(--background-alt)] p-5">
      <h4 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground-muted)]">
        <span className="text-[var(--primary)]">
          <TrainIcon />
        </span>
        {t("bookingCards.rides")}
      </h4>
      <ul className="mt-3 divide-y divide-slate-200">
        {rides.map((ride) => {
          const from = shortName(ride.from);
          const to = shortName(ride.to);
          const link = { ...base, place: ride.from, to: ride.to, start: ride.date };
          const flies = ride.mode === "flight";
          return (
            <li key={`${ride.from}-${ride.to}-${ride.date}`} className="py-4 first:pt-0 last:pb-0">
              <p className="font-semibold text-[var(--foreground)]">
                <span aria-hidden="true">
                  {from} → {to}
                </span>
                <span className="sr-only">{t("bookingCards.fromTo", { from, to })}</span>
              </p>
              <p className="text-sm text-[var(--foreground-muted)]">
                {[dayLabel(ride.date, locale), rideEstimate(ride, t)].filter(Boolean).join(" · ")}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {flies && (
                  <PartnerButton
                    link={{ ...link, partner: "google_flights" }}
                    label={t("bookingCards.flightBetweenAria", { from, to, partner: PARTNER_NAME.google_flights })}
                    solid
                  />
                )}
                <PartnerButton
                  link={{ ...link, partner: "google_maps" }}
                  label={t("bookingCards.rideAria", { from, to, partner: PARTNER_NAME.google_maps })}
                  text={t("bookingCards.trainsAndBuses")}
                  solid={!flies}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm text-[var(--foreground-muted)]">{t("bookingCards.ridesNote")}</p>
    </article>
  );
}
