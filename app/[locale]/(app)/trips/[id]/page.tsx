import { createClientWithViewer } from "@/lib/supabase/server";
import { cookies, headers } from "next/headers";
import { isPhoneRequest } from "@/lib/device/phone-request";
import { ASSISTANT_SEEN_COOKIE } from "@/lib/trip/assistant-seen";
import { redirect, notFound } from "next/navigation";
import { isExploreUgcEnabled } from "@/lib/explore/flag";
import { formatDateRange } from "@/lib/datetime";
import type { ItineraryDay, TripMeta, CollaboratorRole } from "@/types";
import { tripPackingList } from "@/lib/trips/packing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import TripDetailClient from "./TripDetailClient";
import { computeTripDayState } from "@/lib/trip/live";
import TripEngagementSection from "@/components/explore/TripEngagementSection";
import { refreshTripItinerary } from "@/lib/places/refreshItineraryPhotos";
import { withCurrentClosingNotes } from "@/lib/ai/known-closings";
import { getTripDestination } from "@/lib/trips/destination";
import { publicNameOrNull } from "@/lib/profile/public-name";
import { TRIP_COLUMNS } from "@/lib/trips/columns";
import { emailedInviteToken } from "@/lib/invites/emailed-invite";
import { placesToEatCheckDue } from "@/lib/places/kept-trip";
import { logReadError } from "@/lib/supabase/log-read-error";
import { BOOKING_CARDS_ON } from "@/lib/booking/cards-on";
import { flightAirports } from "@/lib/booking/airports";
import { shownPhoto } from "@/lib/images/shown-photo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  // Generic on purpose: the trip's own title would need the page's access
  // check here, and would show to anyone holding the id. noindex: trip pages
  // are personal data.
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "trips.detail" });
  return {
    title: t("pageTitle"),
    robots: { index: false, follow: false },
  };
}

export default async function TripDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; locale: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, locale } = await params;
  const { supabase, claimedId, verified } = await createClientWithViewer();

  // `locale === "en"` → no prefix (next-intl convention for the default locale).
  const localePrefix = locale === "en" ? "" : `/${locale}`;

  // The owner's read starts while the auth server confirms who is asking.
  // Promise.resolve sends it now: a query builder runs only once awaited.
  const ownedBy = (userId: string) =>
    Promise.resolve(supabase.from("trips").select(TRIP_COLUMNS).eq("id", id).eq("user_id", userId).maybeSingle());
  const early = claimedId ? ownedBy(claimedId) : null;
  const user = await verified;

  // Members first: the owner and anyone invited ALWAYS get the editor here,
  // whether or not the trip has a share link.
  //
  // This runs before the non-member redirect below: otherwise, once a trip has
  // a share_token (the "Share" button, the share prompt, publishing, a
  // signed-out share that was later claimed), its owner and collaborators
  // would be sent to the read-only /shared view on every visit and could never
  // edit it again, nor stop sharing, whose only button lives in this editor.
  const owned = user ? await (early && user.id === claimedId ? early : ownedBy(user.id)) : null;
  // Each read below decides between the editor, the public page and a 404, so
  // a refused one goes to the error page instead of reading as "not yours".
  if (owned?.error) throw owned.error;
  let trip = owned?.data ?? null;
  let userRole: CollaboratorRole = "owner";

  if (user && !trip) {
    const { data: collaborator, error: collaboratorError } = await supabase
      .from("trip_collaborators")
      .select(`role, trips(${TRIP_COLUMNS})`)
      .eq("trip_id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (collaboratorError) throw collaboratorError;
    if (collaborator?.trips) {
      // One row (the embed follows trip_id), typed as a list without a schema.
      trip = collaborator.trips as unknown as (typeof collaborator.trips)[number];
      userRole = collaborator.role as CollaboratorRole;
    }
  }

  if (!trip || !user) {
    // A visitor who is not a member of a published trip (search traffic lands
    // here) goes to its public page. Never to /shared/<token>: that link lets
    // its holder join the group, vote and add expenses, so only members get
    // it. RLS shows a non-member no trip but a public one.
    const { data: publicTrip, error: publicError } = await supabase
      .from("trips")
      .select("public_slug, visibility, is_hidden")
      .eq("id", id)
      .maybeSingle();
    if (publicError) throw publicError;
    if (publicTrip?.visibility === "public" && publicTrip.public_slug && !publicTrip.is_hidden) {
      redirect(`${localePrefix}/trip/${publicTrip.public_slug}`);
    }
    if (!user) {
      // Back here after signing in (it used to land on /trips and lose the trip).
      // The language goes on the login page and the destination stays
      // unprefixed: the login page's router adds the language itself, so a
      // prefixed redirect became /it/it/trips/<id>, a 404. A link that opens the
      // page on a chip (?open=who, the owner's email about must-dos) keeps it.
      const open = (await searchParams)?.open;
      const chip = typeof open === "string" && /^[a-z]{1,20}$/.test(open) ? `?open=${open}` : "";
      redirect(`${localePrefix}/auth/login?redirect=${encodeURIComponent(`/trips/${id}${chip}`)}`);
    }
    // Invited by email and not in yet: the invite is the way in, and it's theirs.
    const inviteToken = await emailedInviteToken(id, user.email);
    if (inviteToken) redirect(`${localePrefix}/invite/${inviteToken}`);
    notFound();
  }

  // Collaborator count for voting quorum, the viewer's public name (the byline
  // if they publish) and the activity photo refresh (places_v2 is the source
  // of truth, see lib/places/refreshItineraryPhotos.ts) need only the trip
  // and the viewer, so they go out in one round trip.
  const rawItinerary = (trip.itinerary as ItineraryDay[]) || [];
  const [{ count: collaboratorCount, error: countError }, viewerRead, refreshed] = await Promise.all([
    supabase.from("trip_collaborators").select("*", { count: "exact", head: true }).eq("trip_id", id),
    supabase.from("users").select("display_name").eq("id", user.id).maybeSingle(),
    refreshTripItinerary(rawItinerary),
  ]);
  // The closures its dates meet, from the list as it is now, not as it was when the trip was saved.
  const itinerary = withCurrentClosingNotes(refreshed, getTripDestination(trip));
  // Without the count a group trip would show as a solo one, with no voting.
  if (countError) throw countError;
  const { data: viewerProfile } = logReadError("trip page: viewer name", viewerRead);

  // Total voters = collaborators + owner
  const totalVoters = (collaboratorCount || 0) + 1;
  const isCollaborativeTrip = totalVoters > 1;

  const budget = trip.budget as { total: number; currency: string } | null;
  const tripMeta = (trip.trip_meta as TripMeta) || {};
  const packingList = tripPackingList(trip.packing_list, tripMeta);
  const packingChecked = tripMeta.packing_checked || [];

  // Extract cached travel distances from trip_meta (calculated locally, no API cost)
  const cachedTravelDistances = tripMeta.travel_distances;
  const cachedTravelHash = tripMeta.travel_distances_hash;

  // Owner-side engagement bar + publish toggle. Server-rendered into a prop slot so the existing
  // TripDetailClient client component doesn't need to know about the
  // explore feature at all.
  const isOwnerView = userRole === "owner";
  const isPublic = trip.visibility === "public" && !trip.is_hidden;
  // The profile's name, never the email's local part: this is the Explore
  // byline the share prompt publishes with. The sign-in metadata has no
  // display_name for Google accounts (lib/profile/public-name.ts).
  const ownerName =
    publicNameOrNull((viewerProfile as { display_name?: string | null } | null)?.display_name, user.email) ?? undefined;

  const assistantSeen = (await cookies()).has(ASSISTANT_SEEN_COOKIE);
  // The plan first: on a phone the map waits behind its button.
  const onPhone = isPhoneRequest(await headers());

  // The owner's first open of a kept trip looks up its places to eat.
  const placesToEatDue =
    isOwnerView && placesToEatCheckDue({ endDate: trip.end_date, meta: tripMeta }, new Date().toISOString().slice(0, 10));

  return (
    <TripDetailClient
      trip={{
        id: trip.id,
        title: trip.title,
        description: trip.description,
        status: trip.status,
        startDate: trip.start_date,
        endDate: trip.end_date,
        tags: trip.tags,
        budget,
        itinerary,
        meta: tripMeta,
        packingList,
        packingChecked,
        coverImageUrl: shownPhoto(trip.cover_image_url),
        cachedTravelDistances,
        cachedTravelHash,
        // Read in the same SELECT as the itinerary above, so the two agree.
        // The page seeds its save queue with it once (20260924125000).
        itineraryVersion: typeof trip.itinerary_version === "number" ? trip.itinerary_version : null,
        placesToEatDue,
      }}
      dateRange={formatDateRange(trip.start_date, trip.end_date, locale)}
      liveState={computeTripDayState({
        startDate: trip.start_date,
        endDate: trip.end_date,
        timeZone: tripMeta.timezone ?? null,
      })}
      // The publish tick on the share prompt: only when /explore is
      // reachable AND the trip is not already public. Resolved here because
      // the flag is a server-only env read.
      canPublish={isExploreUgcEnabled() && isOwnerView && !isPublic}
      ownerDisplayName={ownerName}
      isCollaborativeTrip={isCollaborativeTrip}
      userRole={userRole}
      collaboratorCount={totalVoters}
      assistantSeen={assistantSeen}
      mapOpenAtFirst={!onPhone}
      // The airports near the cities its flights go to and home from, found here: the list stays on the server.
      airports={BOOKING_CARDS_ON.trip ? flightAirports(itinerary, getTripDestination(trip)) : undefined}
      // Only when the bar draws something (its own conditions): the page makes a
      // chip of it, and a chip that opens on nothing is worse than none.
      engagementSlot={
        isExploreUgcEnabled() && (isPublic || isOwnerView) ? (
          <TripEngagementSection
            tripId={trip.id}
            viewerId={user.id}
            likeCount={trip.like_count ?? 0}
            saveCount={trip.save_count ?? 0}
            forkCount={trip.fork_count ?? 0}
            isPublic={isPublic}
            isOwner={isOwnerView}
            showPublishToggle={isOwnerView}
            ownerDisplayName={ownerName}
          />
        ) : undefined
      }
    />
  );
}
