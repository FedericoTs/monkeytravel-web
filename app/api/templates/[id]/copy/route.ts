import { NextRequest, after } from "next/server";
import { getAuthenticatedUser } from "@/lib/api/auth";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { TRIP_COLUMNS } from "@/lib/trips/columns";
import { generateActivityId } from "@/lib/utils/activity-id";
import type { ItineraryDay, Activity } from "@/types";
import { completeReferralIfEligible } from "@/lib/referral/completion";
import { captureServerEvent } from "@/lib/posthog/server";
import { incrementTemplateCopyCount } from "@/lib/explore/counters";
import { templateItinerary, templateLocale, templateMeta, templatePacking, templateText } from "@/lib/templates/text";
import { readJsonBody } from "@/lib/api/json-body";
import { requireRow } from "@/lib/api/require-row";
import { shownPhoto } from "@/lib/images/shown-photo";

/**
 * POST /api/templates/[id]/copy
 *
 * Copy a template trip to the user's trips with custom dates
 *
 * Body:
 * - startDate: string (ISO date) - When the trip starts
 * - endDate: string (ISO date) - When the trip ends (optional, calculated from duration)
 * - locale: en | es | it | pt - Language of the copied texts (default en)
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: templateId } = await params;
    const { user, supabase, errorResponse } = await getAuthenticatedUser();
    if (errorResponse) return errorResponse;

    // Parse request body
    const { body, invalidBody } = await readJsonBody(request);
    if (invalidBody) return invalidBody;
    const { startDate } = body;
    const locale = templateLocale(body.locale);

    if (!startDate) {
      return errors.badRequest("startDate is required");
    }

    // Validate startDate format and range before any date math.
    // Bad input (empty string, malformed, far-future) would otherwise
    // produce "Invalid Date" downstream and surface as a 500 RangeError.
    const parsedStart = new Date(startDate);
    if (isNaN(parsedStart.getTime())) {
      return errors.badRequest("Invalid startDate");
    }
    const now = Date.now();
    if (
      parsedStart.getTime() < now - 365 * 24 * 3600 * 1000 ||
      parsedStart.getTime() > now + 5 * 365 * 24 * 3600 * 1000
    ) {
      return errors.badRequest("startDate out of reasonable range");
    }

    // Fetch the template
    const { row: template, errorResponse: fetchError } = await requireRow("template", supabase
      .from("trips")
      .select(TRIP_COLUMNS)
      .eq("id", templateId)
      .eq("is_template", true)
      .single(), "Template not found");
    if (fetchError) return fetchError;

    // Calculate end date based on template duration
    const start = new Date(startDate);
    const durationDays = template.template_duration_days || template.itinerary?.length || 7;
    const end = new Date(start);
    end.setDate(end.getDate() + durationDays - 1);

    // The visitor saw the template in their language; the copy keeps it.
    const text = templateText(template.id, locale, {
      title: template.title,
      short: template.template_short_description || template.description || "",
      full: template.description || "",
    });
    const localizedItinerary = templateItinerary<ItineraryDay>(template.id, locale, template.itinerary || []);

    // Adjust itinerary dates and regenerate activity IDs
    const adjustedItinerary: ItineraryDay[] = localizedItinerary.map(
      (day: ItineraryDay, index: number) => {
        const dayDate = new Date(start);
        dayDate.setDate(dayDate.getDate() + index);

        return {
          ...day,
          date: dayDate.toISOString().split("T")[0],
          activities: day.activities.map((activity: Activity) => ({
            ...activity,
            // Generate new unique IDs for the copied activities
            id: generateActivityId(),
          })),
        };
      }
    );

    // Create the new trip for the user
    const newTrip = {
      user_id: user.id,
      title: text.title,
      description: text.full,
      start_date: startDate,
      end_date: end.toISOString().split("T")[0],
      status: "planning",
      visibility: "private",
      cover_image_url: shownPhoto(template.cover_image_url),
      tags: template.tags,
      budget: template.budget,
      itinerary: adjustedItinerary,
      trip_meta: {
        ...templateMeta(template.id, locale, template.trip_meta ?? {}),
        // Destination lookups read this before the title, which is localized now.
        destination: template.template_destination ?? undefined,
        country_code: template.template_country_code ?? undefined,
      },
      packing_list: Array.isArray(template.packing_list)
        ? templatePacking(template.id, locale, template.packing_list)
        : template.packing_list,
      // Don't copy template fields - this is a regular trip
      is_template: false,
    };

    const { data: createdTrip, error: createError } = await supabase
      .from("trips")
      .insert(newTrip)
      .select("id, title")
      .single();

    if (createError) {
      console.error("[Template Copy] Error creating trip:", createError);
      return errors.internal("Failed to create trip from template", "Template Copy");
    }

    // Increment the template's copy count atomically via RPC.
    // Not read-modify-write: two simultaneous "Use this template" clicks
    // would drop one increment.
    // Migration 20260524_atomic_counters.sql defines the RPC. It runs as the
    // service role (lib/explore/counters.ts); the template lookup and the
    // insert above are the gate. Never throws. In after(), not a floating
    // promise: the function can be frozen once the response is sent, and a
    // floating write is lost with it.
    after(() => incrementTemplateCopyCount(templateId, "Template Copy"));

    // Complete referral if this is user's first trip, in after() like the count above
    after(async () => {
      try {
        // Extract destination from template title (e.g., "Rome Trip" -> "Rome")
        const destination = template.title?.replace(/ Trip$/i, "") || "Unknown";

        // Track trip creation in PostHog
        await captureServerEvent(user.id, "trip_created", {
          trip_id: createdTrip.id,
          destination,
          duration_days: durationDays,
          is_from_template: true,
          template_id: templateId,
        });

        // Complete referral if eligible
        const referralResult = await completeReferralIfEligible(
          supabase,
          user.id,
          createdTrip.id
        );

        if (referralResult.wasReferred && referralResult.refereeRewarded) {
          console.log(`[Template Copy] Referral completed for user ${user.id}`);
        }
      } catch (err) {
        console.error("[Template Copy] Error in referral/tracking:", err);
      }
    });

    return apiSuccess({
      success: true,
      trip: {
        id: createdTrip.id,
        title: createdTrip.title,
      },
      message: "Trip created from template",
    });
  } catch (error) {
    console.error("[Template Copy] Unexpected error:", error);
    return errors.internal("Internal server error", "Template Copy");
  }
}
