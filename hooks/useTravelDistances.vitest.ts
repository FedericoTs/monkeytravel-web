// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { CachedDayTravelData, ItineraryDay } from "@/types";
import { useTravelDistances } from "./useTravelDistances";

vi.spyOn(console, "log").mockImplementation(() => {});

// Two stops about 3 km apart (north of central Paris), on each of two days.
const stop = (id: string, lat: number) => ({ id, name: id, type: "attraction", start_time: "10:00", duration_minutes: 60, coordinates: { lat, lng: 2.3522 } });
const day = (n: number) => ({ day_number: n, date: `2027-05-0${n}`, activities: [stop(`a${n}`, 48.8566), stop(`b${n}`, 48.8836)] }) as unknown as ItineraryDay;
const days = [day(1), day(2)];

/** The cache key as it was before days could go by public transport. */
const oldHash = (itinerary: ItineraryDay[]) =>
  itinerary
    .map((d) => d.activities.map((a) => `${a.id || a.name}:${a.coordinates?.lat || 0},${a.coordinates?.lng || 0}`).join("|"))
    .join("||");

const modes = (result: { current: ReturnType<typeof useTravelDistances> }) =>
  [1, 2].map((n) => result.current.travelData.get(n)?.segments[0]?.mode);

describe("useTravelDistances", () => {
  it("drives a hop of a few kilometres when no day goes by public transport, as before", async () => {
    const { result } = renderHook(() => useTravelDistances(days));
    await waitFor(() => expect(result.current.travelData.size).toBe(2));
    expect(modes(result)).toEqual(["DRIVING", "DRIVING"]);
  });

  it("takes public transport on the days given, and drives on the others", async () => {
    const { result } = renderHook(() => useTravelDistances(days, { transitDays: [1] }));
    await waitFor(() => expect(result.current.travelData.size).toBe(2));
    expect(modes(result)).toEqual(["TRANSIT", "DRIVING"]);
  });

  it("works the legs out again instead of showing drives cached before the days went by public transport", async () => {
    const cached: CachedDayTravelData[] = [1, 2].map((n) => ({
      dayNumber: n,
      // Times no calculation gives, so the cache is told from a fresh estimate.
      segments: [{ fromActivityId: `a${n}`, toActivityId: `b${n}`, mode: "DRIVING", distanceMeters: 4000, durationSeconds: 5940, distanceText: "~4.0 km", durationText: "~99 min" }],
      totalDistanceMeters: 4000,
      totalDurationSeconds: 5940,
    }));
    const { result } = renderHook(() => useTravelDistances(days, { cachedTravelData: cached, cachedHash: oldHash(days), transitDays: [1, 2] }));
    await waitFor(() => expect(modes(result)).toEqual(["TRANSIT", "TRANSIT"]));
    // The same cache is still good for a page that doesn't say which days go by public transport.
    const plain = renderHook(() => useTravelDistances(days, { cachedTravelData: cached, cachedHash: oldHash(days) }));
    await waitFor(() => expect(plain.result.current.travelData.size).toBe(2));
    expect(modes(plain.result)).toEqual(["DRIVING", "DRIVING"]);
    expect(plain.result.current.travelData.get(1)?.segments[0]?.durationText).toBe("~99 min");
  });
});
