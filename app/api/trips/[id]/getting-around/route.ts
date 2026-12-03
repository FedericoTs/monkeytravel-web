import { NextRequest } from "next/server";
import { getAuthenticatedUser, verifyTripOwnership } from "@/lib/api/auth";
import type { TripRouteContext } from "@/lib/api/route-context";
import type { GettingAround, TripMeta } from "@/types";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { readJsonBody } from "@/lib/api/json-body";

const WAYS: ReadonlyArray<GettingAround> = ["transit", "car"];

/**
 * POST /api/trips/[id]/getting-around { getting_around: "transit" | "car" }
 * The owner's choice of how they get between stops (trip_meta.getting_around): the trip page draws the legs between
 * stops by public transport or as drives (lib/trip/transit-cities.ts transitDaysOf). Only the owner, like the travel
 * cache the legs are kept in.
 */
export async function POST(request: NextRequest, context: TripRouteContext) {
  try {
    const { id } = await context.params;
    const { user, supabase, errorResponse } = await getAuthenticatedUser();
    if (errorResponse) return errorResponse;

    const { trip, errorResponse: tripError } = await verifyTripOwnership(supabase, id, user.id, "id, user_id, trip_meta");
    if (tripError) return tripError;

    const { body, invalidBody } = await readJsonBody<{ getting_around?: unknown }>(request);
    if (invalidBody) return invalidBody;
    const way = body.getting_around;
    if (!WAYS.includes(way as GettingAround)) {
      return errors.badRequest('getting_around must be "transit" or "car"');
    }

    const meta: TripMeta = { ...((trip.trip_meta as TripMeta) || {}), getting_around: way as GettingAround };
    const { error } = await supabase
      .from("trips")
      .update({ trip_meta: meta, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", user.id);
    if (error) {
      console.error("[Getting around] Error saving the choice:", error);
      return errors.internal("Failed to save how you get around", "Getting around");
    }
    return apiSuccess({ getting_around: way });
  } catch (error) {
    console.error("[Getting around] Unexpected error:", error);
    return errors.internal("Failed to save how you get around", "Getting around");
  }
}
