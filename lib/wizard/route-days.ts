import type { RouteStop } from "@/components/trips/MultiCityRouteBuilder";

/** The fewest days a base keeps when a route is fitted to another length. */
const MIN_DAYS_A_BASE = 2;

/**
 * A route offered for one length of a trip, fitted to another: the same bases in the same order, each keeping its
 * share of the days (largest remainders first, the earlier base on a tie) and two days at least, or null when the
 * new length can't give every base two days. Pure; the route's "nights" are the days spent in each base.
 */
export function routeForDays(route: RouteStop[], days: number): RouteStop[] | null {
  if (route.length < 2 || !Number.isInteger(days) || days < MIN_DAYS_A_BASE * route.length) return null;
  const total = route.reduce((sum, stop) => sum + stop.nights, 0);
  if (total <= 0) return null;
  if (total === days) return route;
  const shares = route.map((stop) => (stop.nights * days) / total);
  const nights = shares.map((share) => Math.max(MIN_DAYS_A_BASE, Math.floor(share)));
  let left = days - nights.reduce((sum, n) => sum + n, 0);
  const byRemainder = shares
    .map((share, at) => ({ at, rest: share - Math.floor(share) }))
    .sort((a, b) => b.rest - a.rest || a.at - b.at);
  for (let k = 0; left > 0; k = (k + 1) % byRemainder.length, left--) nights[byRemainder[k].at]++;
  // The two-day floor gave out more than there is: take it back from the longest stays.
  while (left < 0) {
    const longest = nights.indexOf(Math.max(...nights));
    if (nights[longest] <= MIN_DAYS_A_BASE) return null;
    nights[longest]--;
    left++;
  }
  return route.map((stop, at) => ({ ...stop, nights: nights[at] }));
}
