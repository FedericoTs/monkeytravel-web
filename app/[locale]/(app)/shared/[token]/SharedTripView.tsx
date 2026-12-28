"use client";

import { useState, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { Link, useRouter } from "@/lib/i18n/routing";
import Image from "next/image";
import dynamic from "next/dynamic";
import type { ItineraryDay, TripMeta, CachedDayTravelData } from "@/types";
import { getTripDestination } from "@/lib/trips/destination";
import { transitDaysOf } from "@/lib/trip/transit-cities";
import { hasCoordinates } from "@/lib/trips/has-coordinates";
import { likeThisDays, planOwnHref, reportPlanOwnClicked, type PlanOwnSurface } from "@/lib/trips/plan-own";
import BackpackerHostelCta from "@/components/trip/BackpackerHostelCta";
import { SharedTripEndAsk, SharedTripTopAsk } from "@/components/trip/SharedTripAsks";
import TodayView from "@/components/trip/TodayView";
import TodayPacking from "@/components/trip/TodayPacking";
import { useLiveTripState } from "@/lib/trip/useLiveTripState";
import { computeTripDayState, type TripDayState } from "@/lib/trip/live";
import { dayBudgetLabel } from "@/lib/trip/day-budget";
import { inPlanCurrency, planCosts } from "@/lib/ai/assistant/plan-costs";
import ReadOnlyItinerary from "@/components/trip/ReadOnlyItinerary";
import AiDisclaimer from "@/components/trip/AiDisclaimer";
import { BOOKING_CARDS_ON } from "@/lib/booking/cards-on";
import type { NearAirport } from "@/lib/booking/trip-cards";
import { isLiveTripParticipantsEnabled } from "@/lib/participants/flag";
import DestinationHero from "@/components/DestinationHero";
import TripPackingEssentials from "@/components/trip/TripPackingEssentials";
import { tripNights } from "@/lib/dates/iso-date";
import { MapToggle, ViewModeToggle } from "@/components/trip/ViewControls";
import { useAuth } from "@/components/auth/AuthProvider";
import MobileBottomNav from "@/components/ui/MobileBottomNav";
import { AnonymousActivityVoteBar } from "@/components/trip/AnonymousActivityVoteBar";
import { useSharedVotes } from "@/hooks/useSharedVotes";
import { useOwnerClaim, useSharedTripVisit } from "@/hooks/useSharedTripVisit";
import { useTravelDistances } from "@/hooks/useTravelDistances";
import { StoryWayIn } from "@/components/story/StoryWayIn";
import { ensureActivityIds } from "@/lib/utils/activity-id";
import { useCurrency } from "@/lib/locale";
import { useTranslations } from "next-intl";
import { tripNear } from "@/lib/trips/cover";

function MapLoading() {
  const t = useTranslations("common");
  return (
    <div className="h-[400px] bg-slate-100 rounded-xl animate-pulse flex items-center justify-center">
      <span className="text-slate-500">{t("map.loading")}</span>
    </div>
  );
}

// Dynamic import for TripMap to avoid SSR issues with Google Maps
const TripMap = dynamic(() => import("@/components/TripMap"), {
  ssr: false,
  loading: () => <MapLoading />,
});

// ExportMenu only matters once the user opens its dropdown — defer to keep its
// PDF/iCal generation libs out of the initial /shared/[token] bundle.
const ExportMenu = dynamic(() => import("@/components/trip/ExportMenu"), { ssr: false });

// The booking cards show only on a share link: the public page, which shares this view, never loads them.
const TripBookingCards = dynamic(() => import("@/components/booking/TripBookingCards"));

/** The trip as the view shows it (see view-trip.ts for a stored row's). */
export type SharedTrip = SharedTripViewProps["trip"];

interface SharedTripViewProps {
  trip: {
    id: string;
    title: string;
    description?: string;
    status: string;
    startDate: string;
    endDate: string;
    tags?: string[];
    budget: { total: number; currency: string } | null;
    itinerary: ItineraryDay[];
    sharedAt?: string;
    meta?: TripMeta;
    packingList?: string[];
    /** Cached travel distances from trip_meta - eliminates recalculation */
    cachedTravelDistances?: CachedDayTravelData[];
    /** Hash of itinerary when travel distances were calculated */
    cachedTravelHash?: string;
  };
  /**
   * The share link's token: holding it is access to the group (joining,
   * votes, Today's actions, expenses). The public /trip/[slug] page passes
   * `publicPage` instead, and the view is read-only.
   */
  shareToken?: string;
  /** The public page's canonical URL, which sharing uses there. */
  publicPage?: { url: string };
  dateRange: string;
  /**
   * Persisted cover image URL (column `trips.cover_image_url`). The hero runs
   * with disableApiCalls (no Google Places calls from anonymous viewers), so
   * this is its only photo source; without it the hero shows the gradient.
   */
  coverImageUrl?: string | null;
  /**
   * Optional server-rendered engagement bar (like + save + fork), passed in by
   * the page so auth, flag and counts resolve server-side instead of drilling
   * DB state into this client component. Renders above the map, and only when
   * the participants flag is off.
   */
  engagementSlot?: React.ReactNode;
  /**
   * Which surface this render is, for the trip_views beacon. Undefined means
   * do not record: the only callers that should count are /shared/[token]
   * and /trip/[slug].
   */
  viewSource?: "shared" | "public";
  /**
   * True when the signed-in viewer owns this trip. Resolved server-side in
   * both page.tsx callers. Here the owner is shown "Who's going", and the
   * recipient's "I'm going" bar must NOT appear.
   */
  isOwner?: boolean;
  /**
   * Set when the viewer is the owner or a collaborator: the link back to the
   * editor, since members also reach this view through their own share link.
   */
  editorHref?: string;
  /** Server-computed live day-state. Refined on the client with the viewer tz. */
  liveState?: TripDayState;
  /**
   * The app's tab bar under the page. Not for someone signed out on a share
   * link: Home, My trips and Profile hold nothing of theirs, and the page's own
   * ways on ("Plan your own", the footer) stay.
   */
  tabBar?: boolean;
  /** Server-found, on a share link: the airports near the cities the trip flies to and home from (lib/booking/airports.ts). */
  airports?: Record<string, NearAirport[]>;
}

export default function SharedTripView({ trip, shareToken, publicPage, dateRange, coverImageUrl, engagementSlot, viewSource, isOwner = false, editorHref, liveState, tabBar = true, airports }: SharedTripViewProps) {
  const t = useTranslations('common');
  const router = useRouter();
  // The one Back: to the page they came from, or home when this page is where their visit began (a link opened
  // from a chat has nothing behind it, and going back did nothing).
  const goBack = () => (window.history.length > 1 ? window.history.back() : router.push("/"));
  // A live trip opens on Today, for every viewer.
  const fallbackDayState = useMemo<TripDayState>(
    () => liveState ?? computeTripDayState({ startDate: trip.startDate, endDate: trip.endDate, timeZone: null }),
    [liveState, trip.startDate, trip.endDate],
  );
  const dayState = useLiveTripState(fallbackDayState, trip.startDate, trip.endDate);
  const searchParams = useSearchParams();
  // ?day=K, from the owner's "send to the group": opens on that day, unless
  // it is today, which Today mode already shows.
  const linkedDay = Number(searchParams?.get("day"));
  const opensOnLinkedDay =
    Number.isInteger(linkedDay) &&
    trip.itinerary.some((d) => d.day_number === linkedDay) &&
    !(fallbackDayState.isLive && fallbackDayState.dayNumber === linkedDay);
  const [todayMode, setTodayMode] = useState(!opensOnLinkedDay);
  const showToday = dayState.isLive && todayMode;

  // The share API appends the owner's referral code to the link as
  // ?ref=OWNERCODE. Capture it so we can (a) persist it for a later
  // nav-driven signup and (b) carry it on the "Plan your own trip" CTA below.
  const referralCode = searchParams?.get("ref")?.trim() || null;

  // ?vote=1 means the planner sent this specifically to ask for votes (the
  // crew-mode share). Everyone gets the vote invitation; this makes it read
  // as the personal ask it actually was.
  const crewAsk = searchParams?.get("vote") === "1";
  // The recipient page is built around "I'm going". Off
  // (NEXT_PUBLIC_LIVE_TRIP_PARTICIPANTS=off) returns the browse layout. The
  // public page keeps the layout, but every group control needs the token.
  const participantsEnabled = isLiveTripParticipantsEnabled();

  // With participants on, a recipient lands on title · dates · going → Day 1:
  // the map is one tap away ("Show map") rather than 400px above the first
  // activity.
  const [showMap, setShowMap] = useState(!participantsEnabled);
  const [viewMode, setViewMode] = useState<"timeline" | "cards">("cards");
  const [selectedDay, setSelectedDay] = useState<number | null>(opensOnLinkedDay ? linkedDay : null);
  // Who is reading decides what the page asks of them.
  const { user: viewer, loading: viewerLoading } = useAuth();
  useSharedTripVisit({ tripId: trip.id, viewSource, referralCode, shareToken, viewer, viewerLoading });
  const ownerPending = useOwnerClaim({ shareToken, tripId: trip.id, signedIn: !viewerLoading && !!viewer });

  // Votes go through the share link, so the public page shows none.
  const canVote = !!shareToken;
  const { voteTallies, myVotes, pendingVoteId, hasDisplayName, afterVoteId, dismissAfterVote, handleVote } = useSharedVotes({
    shareToken,
    isOwner,
  });

  // Currency conversion hook - converts to user's preferred currency
  const { convert: convertCurrency, format: formatCurrency, exchangeRates } = useCurrency();

  const formatDayBudget = (day: ItineraryDay): string =>
    dayBudgetLabel(day, { convert: convertCurrency, format: formatCurrency }, t('activity.free'), trip.budget?.currency || "USD");

  // Prefer trip_meta.destination (canonical) over title-strip — see
  // lib/trips/destination.ts. Matters for non-English / renamed trips.
  const destination = getTripDestination(trip);

  const likeThis = likeThisDays(shareToken, destination, trip.itinerary.length);
  const planOwn = planOwnHref({ destination, days: likeThis, referralCode });
  const firePlanOwnClicked = (surface: PlanOwnSurface) =>
    reportPlanOwnClicked({ tripId: trip.id, destination, referralCode, surface });

  const afterVoteNudge = (
    <div
      data-testid="after-vote-plan-own"
      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[var(--background-warm)] px-3 py-2"
    >
      <p className="text-xs text-slate-700">{t("shared.vote.afterVote.text")}</p>
      <div className="flex shrink-0 items-center gap-1">
        <Link
          href={planOwn}
          onClick={() => firePlanOwnClicked("after_vote")}
          className="text-xs font-semibold text-slate-900 underline underline-offset-2"
        >
          {t("shared.vote.afterVote.cta")}
        </Link>
        <button
          type="button"
          onClick={dismissAfterVote}
          aria-label={t("buttons.close")}
          className="px-1 text-sm leading-none text-slate-500 hover:text-slate-700"
        >
          ×
        </button>
      </div>
    </div>
  );

  // Memoize ensureActivityIds to prevent generating new UUIDs on every render
  const displayItinerary = useMemo(
    () => ensureActivityIds(trip.itinerary),
    [trip.itinerary]
  );

  // Fetch travel distances between activities
  // Uses local Haversine calculation - NO external API calls!
  // For shared trips, we use cached data from trip_meta if available (no tripId to save new calculations)
  // Legs of more than a walk go by public transport on days in a city visitors get around that way, unless the
  // owner chose how they get around.
  const gettingAround = trip.meta?.getting_around;
  const transitDays = useMemo(
    () => transitDaysOf(displayItinerary, destination, gettingAround),
    [displayItinerary, destination, gettingAround]
  );
  const { travelData, isLoading: travelLoading } = useTravelDistances(displayItinerary, {
    cachedTravelData: trip.cachedTravelDistances,
    cachedHash: trip.cachedTravelHash,
    transitDays,
  });

  const nights = tripNights(trip.startDate, trip.endDate);

  // Calculate total activities
  const activitiesCount = useMemo(
    () => displayItinerary.reduce((acc, day) => acc + day.activities.length, 0),
    [displayItinerary]
  );
  // What the plan's own stops cost, per person, as the trip page shows it:
  // each stop in the plan's currency first, at the page's rates.
  const planTotal = useMemo(() => {
    const days = inPlanCurrency(displayItinerary, exchangeRates, trip.budget?.currency || "USD");
    return days ? planCosts(days) : null;
  }, [displayItinerary, exchangeRates, trip.budget?.currency]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-white">
      {/* Hero with Cover Image - Enhanced with weather and stats. The page's header
          landmark: the trip's title, dates and badges. */}
      <header>
        <DestinationHero
          destination={destination}
          title={trip.title}
          subtitle={trip.description}
          dateRange={dateRange}
          budget={planTotal ? { total: planTotal.total, currency: planTotal.currency } : undefined}
          budgetNote={t("tripTotal.perPerson")}
          budgetHint={t("tripTotal.hint")}
          days={trip.itinerary.length}
          nights={nights}
          activitiesCount={activitiesCount}
          weatherNote={trip.meta?.weather_note}
          highlights={trip.meta?.highlights}
          tags={trip.tags}
          showBackButton={true}
          onBack={goBack}
          coverImageUrl={coverImageUrl}
          disableApiCalls={!!coverImageUrl}
          near={coverImageUrl ? undefined : tripNear(trip.itinerary)}
        >
          {/* Shared + Backpacker badge stack — top-right of hero. Trips
              generated in Backpacker Mode get a "Backpacker route" pill. */}
          <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
            <span className="px-3 py-1.5 rounded-full text-sm font-medium shadow-lg bg-purple-100 text-purple-700">
              {t('shared.sharedTrip')}
            </span>
            {trip.meta?.travel_style === "backpacker" && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium shadow-lg bg-emerald-700 text-white">
                <span aria-hidden>🎒</span>
                {t('shared.backpackerRoute')}
              </span>
            )}
          </div>
        </DestinationHero>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 sm:py-8">
        {editorHref && (
          <div
            data-testid="member-edit-bar"
            className="mb-6 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-slate-700">{t("share.memberEdit.note")}</p>
            <Link
              href={editorHref}
              data-testid="member-edit-link"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
            >
              {t("share.memberEdit.cta")}
            </Link>
          </div>
        )}
        {/* The one who made the link can also show the trip off: its story, which opens on a guess. */}
        {shareToken && (isOwner || ownerPending) && (
          <StoryWayIn
            token={shareToken}
            from="shared"
            className="mb-6 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
          />
        )}
        <SharedTripTopAsk
          participantsEnabled={participantsEnabled}
          isOwner={isOwner}
          shareToken={shareToken}
          crewAsk={crewAsk}
          planOwnHref={planOwn}
          onPlanOwn={firePlanOwnClicked}
          tripId={trip.id}
          tripTitle={trip.title}
          publicUrl={publicPage?.url}
        />

        {/* Backpacker Mode — Hostelworld CTA. Only renders when the
            trip was generated in Backpacker Mode (trip_meta.travel_style).
            Its logged clicks are the evidence for a Hostelworld partnership. */}
        {trip.meta?.travel_style === "backpacker" && (
          <BackpackerHostelCta
            tripId={trip.id}
            destination={destination}
            startDate={trip.startDate}
            endDate={trip.endDate}
            className="mb-6"
          />
        )}

        {showToday && (
          <TodayView
            itinerary={displayItinerary}
            dayState={dayState}
            currency={trip.budget?.currency}
            weatherNote={trip.meta?.weather_note}
            onViewFullItinerary={() => setTodayMode(false)}
            tripId={trip.id}
            apiBase={shareToken ? `/api/shared/${shareToken}` : undefined}
            packingItems={trip.packingList}
            className="mb-6"
          />
        )}

        {/* "Packed?" the day before the trip — Today mode isn't shown yet
            (the trip isn't live), so surface the checklist on its own. */}
        {!showToday &&
          dayState.phase === "upcoming" &&
          dayState.daysUntilStart !== null &&
          dayState.daysUntilStart <= 1 &&
          (trip.packingList?.length ?? 0) > 0 && (
            <TodayPacking items={trip.packingList!} tripId={trip.id} defaultOpen className="mb-6" />
          )}

        {!showToday && (
        <>
        {dayState.isLive && !todayMode && (
          <button
            type="button"
            onClick={() => setTodayMode(true)}
            data-testid="back-to-today"
            className="mb-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)]/10 px-3 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--primary)]/15"
          >
            <span aria-hidden>←</span> {t("today.backToToday")}
          </button>
        )}
        {/* Controls Bar. The page's Back is the hero's: a second arrow here went somewhere else (home). */}
        <div className="flex flex-wrap items-center justify-end gap-3 sm:gap-4 mb-6">
          <div className="flex items-center gap-2 sm:gap-3">
            <ViewModeToggle value={viewMode} onChange={setViewMode} labels={{ cards: t('trip.cards'), timeline: t('trip.timeline') }} />
            <MapToggle shown={showMap} onToggle={() => setShowMap(!showMap)} labels={{ show: t('trip.showMap'), hide: t('trip.hideMap') }} />

            {/* Export Menu */}
            <ExportMenu
              trip={{
                title: trip.title,
                description: trip.description,
                startDate: trip.startDate,
                endDate: trip.endDate,
                budget: trip.budget,
                itinerary: displayItinerary,
              }}
              surface={publicPage ? "public_trip" : "shared_view"}
            />
          </div>
        </div>

        {/* Like / save / fork action bar. Server-rendered slot — empty when
            the explore flag is off or the trip isn't public. Sits right above
            the map so it's reachable without scrolling on mobile. Flag-off
            layout only: with participants on, ParticipantsBar replaces it. */}
        {!participantsEnabled && engagementSlot && (
          <div className="mb-6 flex items-center justify-start">
            {engagementSlot}
          </div>
        )}

        {/* Interactive Map */}
        {showMap && hasCoordinates(displayItinerary) && (
          <div className="mb-8">
            {/* TripMap contains its own throw (a null map ref on iOS Safari):
                the itinerary still renders. */}
            <TripMap
              days={displayItinerary}
              destination={destination}
              selectedDay={selectedDay}
              className="h-[400px]"
              disableApiCalls={true}
            />
          </div>
        )}

        <ReadOnlyItinerary
          days={displayItinerary}
          selectedDay={selectedDay}
          onSelectDay={setSelectedDay}
          viewMode={viewMode}
          travelData={travelData}
          travelLoading={travelLoading}
          currency={trip.budget?.currency}
          fallbackCurrency="USD"
          pace={trip.meta?.pace}
          dayTitle={(day) => t("trip.dayLabel", { number: day.day_number })}
          budgetLabel={t("shared.estBudget")}
          formatDayBudget={formatDayBudget}
          emptyTitle={t("shared.noItinerary")}
          emptyMessage={t("shared.noItineraryDesc")}
          activityExtra={
            canVote
              ? (activity) =>
                  activity.id && (
                    <>
                      <AnonymousActivityVoteBar
                        activityId={activity.id}
                        tally={voteTallies[activity.id] ?? { up: 0, down: 0 }}
                        myVote={myVotes[activity.id] ?? null}
                        hasDisplayName={hasDisplayName}
                        pending={pendingVoteId === activity.id}
                        onVote={handleVote}
                      />
                      {afterVoteId === activity.id && afterVoteNudge}
                    </>
                  )
              : undefined
          }
        />

        {/* The flights, beds and rides between cities still to book, for the people the link was sent to. Each
            books for themselves: no party filled in. Not on the public page, a trip someone else is taking. */}
        {BOOKING_CARDS_ON.shared && shareToken && (
          <TripBookingCards
            days={displayItinerary}
            destination={destination}
            surface="shared"
            tripId={trip.id}
            airports={airports}
            className="mt-12"
          />
        )}

        </>
        )}

        {/* Journey Essentials - Premium Packing List */}
        {trip.packingList && trip.packingList.length > 0 && (
          <TripPackingEssentials
            items={trip.packingList}
            destination={destination}
          />
        )}

        <AiDisclaimer title={t("share.savedHero.aiTitle")}>{t("share.savedHero.aiDescription")}</AiDisclaimer>

        <SharedTripEndAsk
          participantsEnabled={participantsEnabled}
          isOwner={isOwner}
          shareToken={shareToken}
          crewAsk={crewAsk}
          planOwnHref={planOwn}
          onPlanOwn={firePlanOwnClicked}
          ownerPending={ownerPending}
          tripOver={dayState.phase === "past"}
          viewerEmail={viewer?.email}
          destination={destination}
          likeThisDays={likeThis}
        />
      </main>

      {/* Footer */}
      <footer className="bg-slate-50 border-t border-slate-200 mt-16">
        <div className="max-w-6xl mx-auto px-4 py-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <Link href="/" className="flex items-center gap-2">
              <Image
                src="/images/logo.png"
                alt="MonkeyTravel Logo"
                width={28}
                height={28}
                className="w-7 h-7 object-contain"
              />
              <span className="font-semibold text-slate-900">MonkeyTravel</span>
            </Link>
            <p className="text-sm text-slate-500">
              {t('shared.footerTagline')}
            </p>
            <Link
              href={planOwn}
              onClick={() => firePlanOwnClicked("page_footer")}
              className="text-sm text-[var(--foreground)] underline decoration-[var(--primary)] decoration-2 underline-offset-4 hover:decoration-[var(--primary-dark)] font-semibold"
            >
              {t("share.savedHero.planOwnButtonGeneric")}
            </Link>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      {tabBar && <MobileBottomNav activePage="shared-trip" />}
    </div>
  );
}
