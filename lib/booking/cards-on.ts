import type { GoSurface } from "./go";

/**
 * Where the trip booking cards (components/booking/TripBookingCards.tsx) show.
 * Each surface is switched on by changing its line here; until then the plan
 * screen keeps its list of booking links and a saved trip shows none.
 */
export const BOOKING_CARDS_ON: Record<GoSurface, boolean> = {
  plan: false,
  trip: false,
  shared: false,
};
