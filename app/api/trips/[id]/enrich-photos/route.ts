import { NextRequest } from "next/server";
import { getAuthenticatedUser, verifyTripOwnership } from "@/lib/api/auth";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { enrichTripRecord } from "@/lib/images/enrichTrip";
import { shownPhoto } from "@/lib/images/shown-photo";
import { captureServerEvent } from "@/lib/posthog/server";
import { pickCoverFromItinerary } from "@/lib/trips/cover";
import { foundPhotos } from "@/lib/trips/keep-place-photos";

/**
 * Enrich Activity Photos API
 *
 * Finds photos of the places themselves for a SAVED trip's activities and
 * writes them back into the itinerary.
 *
 * Why this exists: a plan is generated without waiting for photos, so stops
 * ship with a photo already known or a stand-in. This runs when the owner opens
 * a kept trip (TripDetailClient), not on each planner save; the response lists
 * the photos found for the page to show at once. Owner-only
 * (verifyTripOwnership); a kept trip is a high-value object.
 *
 * Idempotent + cheap to re-run: photos already found are kept. Safe to call
 * again after a regeneration.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: tripId } = await params;
    const { user, supabase, errorResponse } = await getAuthenticatedUser();
    if (errorResponse) return errorResponse;

    const { trip, errorResponse: tripError } = await verifyTripOwnership(
      supabase,
      tripId,
      user.id,
      "id, user_id, itinerary, title, trip_meta, itinerary_version, cover_image_url"
    );
    if (tripError) return tripError;

    // Cooldown-exempt: a regeneration right after save introduces new
    // stand-ins that deserve an immediate upgrade.
    const outcome = await enrichTripRecord(
      supabase,
      {
        id: tripId,
        title: trip.title as string | null,
        itinerary: trip.itinerary,
        trip_meta: trip.trip_meta,
        itinerary_version: Number(trip.itinerary_version ?? 0),
      },
      { respectCooldown: false }
    );

    // A trip saved without a cover (its destination matched no stock photo,
    // or the browser's request for one never landed) gets one from its own
    // place photos, so it never reaches My Trips bare; so does one whose cover
    // the site no longer shows. Only while the column still holds what was
    // read: a cover set in the meantime wins.
    let coverSet = false;
    const stored = trip.cover_image_url as string | null;
    const cover = shownPhoto(stored) ? null : pickCoverFromItinerary(outcome.itinerary);
    if (cover) {
      const write = supabase.from("trips").update({ cover_image_url: cover }).eq("id", tripId);
      const { data: covered, error: coverError } = await (
        stored ? write.eq("cover_image_url", stored) : write.is("cover_image_url", null)
      ).select("id");
      if (coverError) console.error("[EnrichPhotos] cover write failed:", coverError.message);
      coverSet = !coverError && Array.isArray(covered) && covered.length > 0;
    }

    if (outcome.skipped !== "no_itinerary") {
      captureServerEvent(user.id, "photos_enriched", {
        trip_id: tripId,
        trigger: "save",
        skipped: outcome.skipped,
        real_before: outcome.before.real,
        real_after: outcome.after.real,
        total_activities: outcome.after.total,
        cover_set: coverSet,
      }).catch(() => {});
    }

    // `updated` = activities upgraded to a real photo THIS call (the old
    // response returned the DAY count here, which made the one success
    // signal unusable as a metric).
    return apiSuccess({
      success: true,
      updated: outcome.after.real - outcome.before.real,
      real: outcome.after.real,
      total: outcome.after.total,
      skipped: outcome.skipped,
      photos: foundPhotos(outcome.itinerary),
    });
  } catch (error) {
    console.error("[EnrichPhotos] Error:", error);
    return errors.internal("Failed to enrich photos", "EnrichPhotos");
  }
}
