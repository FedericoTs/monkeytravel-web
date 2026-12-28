import { pickCoverFromItinerary } from "@/lib/trips/cover";
import { createAdminClient } from "@/lib/supabase/admin";
import { logReadError } from "@/lib/supabase/log-read-error";
import type { ItineraryDay } from "@/types";

type Row = { id: string; day1: ItineraryDay["activities"] | null; day2: ItineraryDay["activities"] | null; day3: ItineraryDay["activities"] | null };

/**
 * The same cards, a public trip left without a cover taking the photo of a sight from its own first days. Only those
 * trips are read, and only the days looked at. A failed read leaves the card its gradient.
 */
export async function withStopCovers<Card extends { id: string; coverImage: string | null }>(cards: Card[]): Promise<Card[]> {
  const bare = cards.filter((card) => !card.coverImage).map((card) => card.id);
  if (!bare.length) return cards;
  const { data } = logReadError("covers from a trip's stops", await createAdminClient()
    .from("trips")
    .select("id, day1:itinerary->0->activities, day2:itinerary->1->activities, day3:itinerary->2->activities")
    .in("id", bare)
    .eq("visibility", "public"));
  const covers = new Map(((data ?? []) as unknown as Row[]).map((row) => [
    row.id,
    pickCoverFromItinerary([row.day1, row.day2, row.day3].map((stops) => ({ activities: Array.isArray(stops) ? stops : [] }) as unknown as ItineraryDay)),
  ]));
  return cards.map((card) => (card.coverImage ? card : { ...card, coverImage: covers.get(card.id) ?? null }));
}
