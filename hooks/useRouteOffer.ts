"use client";

import { useEffect, useState } from "react";
import type { RouteStop } from "@/components/trips/MultiCityRouteBuilder";
import { fetchRouteOffer, ROUTE_TIMEOUT_MS } from "@/lib/wizard/route-offer";
import { routeForDays } from "@/lib/wizard/route-days";

/** A pause after the last change before asking, so typing a place or moving dates asks once. */
const SETTLE_MS = 1000;

/** What a route was asked for: the place, the days, the month (the season changes the route) and the language. */
type Asked = [place: string, days: number, month: string, locale: string];

/**
 * The route step 1 offers for `ask` (lib/wizard/route-offer.ts routeOfferAsk),
 * asked once the place and dates have settled: two to five bases, or null. An
 * answer is kept for the visit, so going back to a place and length asked
 * before shows it again without asking. When only the dates change, the route
 * already offered for the place stays, fitted to the new length, while the new
 * length is asked and if its answer offers none: the same place got two bases,
 * then none for a day less, then two again.
 */
export function useRouteOffer(ask: { place: string; days: number } | null, startDate: string, locale: string): RouteStop[] | null {
  const asked: Asked | null = ask ? [ask.place.toLowerCase(), ask.days, startDate.slice(0, 7), locale] : null;
  const key = asked ? JSON.stringify(asked) : null;
  const [answers, setAnswers] = useState<Record<string, RouteStop[]>>({});
  const answered = key !== null && key in answers;

  useEffect(() => {
    if (!ask || key === null || answered) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const settle = setTimeout(() => {
      timeout = setTimeout(() => controller.abort(), ROUTE_TIMEOUT_MS);
      void fetchRouteOffer({ ...ask, startDate, locale }, controller.signal).then((route) => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setAnswers((a) => ({ ...a, [key]: route }));
      });
    }, SETTLE_MS);
    return () => {
      clearTimeout(settle);
      clearTimeout(timeout);
      controller.abort();
    };
    // `key` stands for the place, the days, the month and the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, answered]);

  if (!asked || key === null) return null;
  const route = answers[key];
  if (route && route.length >= 2) return route;
  // The last route offered for this place, month and language at another length, fitted to this one.
  const earlier = Object.entries(answers)
    .map(([k, stops]) => ({ at: JSON.parse(k) as Asked, stops }))
    .filter(({ at, stops }) => at[0] === asked[0] && at[2] === asked[2] && at[3] === asked[3] && at[1] !== asked[1] && stops.length >= 2)
    .at(-1);
  return earlier ? routeForDays(earlier.stops, asked[1]) : null;
}
