"use client";

import { useEffect, useState } from "react";
import { localTodayISO } from "@/lib/utils/date-local";
import { createClient } from "@/lib/supabase/client";
import { logReadError } from "@/lib/supabase/log-read-error";
import { getTripDestination } from "@/lib/trips/destination";
import { isSameDestination } from "@/lib/trips/sameDestination";

export interface UpcomingTrip {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  trip_meta?: unknown;
}

/**
 * The traveller's own saved trip to `destination` that hasn't started yet, the last one they saved, or null. Their
 * trips are read once, when they first name a place. A cancelled trip was set aside, so it isn't one. A failed read
 * is no trip: the form goes on as before.
 */
export function useUpcomingTripTo(userId: string | null, destination: string): UpcomingTrip | null {
  const [trips, setTrips] = useState<{ userId: string; rows: UpcomingTrip[] } | null>(null);
  const toRead = userId && destination.trim() && trips?.userId !== userId ? userId : null;

  useEffect(() => {
    if (!toRead) return;
    let current = true;
    void createClient()
      .from("trips")
      .select("id, title, start_date, end_date, trip_meta")
      .eq("user_id", toRead)
      .is("deleted_at", null)
      .neq("status", "cancelled")
      .gt("start_date", localTodayISO())
      .order("created_at", { ascending: false })
      .limit(20)
      .then((answer) => {
        const { data } = logReadError("upcoming trips", answer);
        if (current) setTrips({ userId: toRead, rows: data ?? [] });
      });
    return () => {
      current = false;
    };
  }, [toRead]);

  if (!userId || trips?.userId !== userId) return null;
  return trips.rows.find((trip) => isSameDestination(getTripDestination(trip), destination)) ?? null;
}
