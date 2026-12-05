import type { GoSurface } from "./go";

/**
 * Where the trip booking cards (components/booking/TripBookingCards.tsx) show.
 * Each surface is switched on by changing its line here. A saved trip opens
 * them from its chip, and the page its share link opens shows them after the
 * days; the plan screen keeps its list of booking links until its own test of
 * the Save step is read, so one change there is measured at a time.
 */
export const BOOKING_CARDS_ON: Record<GoSurface, boolean> = {
  plan: false,
  trip: true,
  shared: true,
};
