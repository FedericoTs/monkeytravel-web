"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { useUpcomingTripTo } from "@/hooks/useUpcomingTripTo";
import { formatDateRange } from "@/lib/datetime";
import { Link } from "@/lib/i18n/routing";
import { capture } from "@/lib/posthog/events";

/**
 * Under step 1's destination, when the account already has an upcoming trip there: planning it again was how people
 * changed its dates, and they ended up with two. The link opens that trip on its dates; the form goes on as it was
 * for a second trip.
 */
export default function SavedTripDates({
  userId,
  destination,
  locale,
}: {
  userId: string | null;
  destination: string;
  locale: string;
}) {
  const t = useTranslations("trips");
  const trip = useUpcomingTripTo(userId, destination);
  const tripId = trip?.id ?? null;
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    if (!tripId || shownFor.current === tripId) return;
    shownFor.current = tripId;
    void capture("wizard_saved_trip_dates", { action: "shown" });
  }, [tripId]);

  if (!trip) return null;
  return (
    <p className="text-sm text-slate-700" role="status" data-saved-trip-dates>
      {t("wizard.changeDates.savedTrip", { title: trip.title, range: formatDateRange(trip.start_date, trip.end_date, locale) })}{" "}
      <Link
        href={`/trips/${trip.id}?open=dates`}
        onClick={() => void capture("wizard_saved_trip_dates", { action: "opened" })}
        className="inline-flex min-h-[40px] pointer-coarse:min-h-[44px] items-center font-medium text-[var(--foreground)] underline underline-offset-2"
      >
        {t("wizard.changeDates.savedTripLink")}
      </Link>
    </p>
  );
}
