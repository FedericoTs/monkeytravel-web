/**
 * The planner landing pages. The sitemap and the footer both read this list, so a
 * new page gets its links with no second step. Google gives little weight to a page
 * only the sitemap mentions.
 */
export const PLANNER_PAGES = [
  { path: "/free-ai-trip-planner", label: "freeAi" },
  { path: "/group-trip-planner", label: "group" },
  { path: "/family-trip-planner", label: "family" },
  { path: "/solo-trip-planner", label: "solo" },
  { path: "/weekend-trip-planner", label: "weekend" },
  { path: "/budget-trip-planner", label: "budget" },
  { path: "/multi-city-trip-planner", label: "multiCity" },
  { path: "/backpacker", label: "backpacker" },
  { path: "/ai-itinerary-generator", label: "itinerary" },
  { path: "/honeymoon-planner", label: "honeymoon" },
  { path: "/japan-trip-planner", label: "japan" },
  { path: "/italy-trip-planner", label: "italy" },
] as const;

/**
 * Where a planner page's buttons go: the planner set up for the trip the page is about, so someone who searched for
 * a family trip planner starts with Family chosen under "Who's coming?" (and the children's ages under it) instead
 * of answering again what they searched for. The planner keeps only answers it offers (isChosenTripIntent, and the
 * three budget levels in its page.tsx), so a wrong value here opens a blank planner, never a broken one. `from`
 * names the link in the planner's prefill event, which only a trip shape (here the budget) sends.
 */
export const PLANNER_PAGE_LINKS = {
  "/family-trip-planner": "/trips/new?who=family",
  "/solo-trip-planner": "/trips/new?who=solo",
  "/group-trip-planner": "/trips/new?who=group",
  "/budget-trip-planner": "/trips/new?budget=budget&from=planner",
  // A honeymoon is offered to a couple only (lib/wizard/answers.ts occasionsFor), so the link says both.
  "/honeymoon-planner": "/trips/new?who=couple&occasion=honeymoon",
  // A country typed (not picked from the suggestions) gets the route offer from five days (lib/wizard/route-offer.ts).
  "/japan-trip-planner": "/trips/new?destination=Japan&from=planner",
  "/italy-trip-planner": "/trips/new?destination=Italy&from=planner",
} as const;

/**
 * A country page's place, named in each page language: the planner greets them with the place as the link gives it
 * ("Pianifichiamo Giappone", not "Japan" on an Italian page). Languages not listed get the English name.
 */
const LINK_PLACE_NAMES: Partial<Record<keyof typeof PLANNER_PAGE_LINKS, Record<string, string>>> = {
  "/japan-trip-planner": { en: "Japan", es: "Japón", it: "Giappone", pt: "Japão" },
  "/italy-trip-planner": { en: "Italy", es: "Italia", it: "Italia", pt: "Itália" },
};

/** A planner page's button link for the page's language: the link itself, with a country page's place in that language. */
export function plannerPageLink(path: keyof typeof PLANNER_PAGE_LINKS, locale: string): string {
  const link = PLANNER_PAGE_LINKS[path];
  const names = LINK_PLACE_NAMES[path];
  if (!names) return link;
  const url = new URL(link, "https://monkeytravel.app");
  url.searchParams.set("destination", names[locale] ?? names.en);
  return `${url.pathname}${url.search}`;
}

/**
 * Planner pages the footer leaves out. The free-planner and itinerary pages ask for the home page's own searches,
 * and a link from every page under those words tells Google another page is the site's answer to them. A new page
 * joins the footer in a change of its own: a link added to every page of the site is read apart from the page
 * itself. All of them stay in the sitemap and in the articles that name them.
 */
export const NOT_IN_FOOTER: ReadonlySet<string> = new Set(["/free-ai-trip-planner", "/ai-itinerary-generator", "/honeymoon-planner", "/japan-trip-planner", "/italy-trip-planner"]);

/** The footer's list, on every page. The home page comes first under its own words: "Free AI Trip Planner" is its title. */
export const FOOTER_PLANNERS: ReadonlyArray<{ path: string; label: (typeof PLANNER_PAGES)[number]["label"] }> = [
  { path: "/", label: "freeAi" },
  ...PLANNER_PAGES.filter(({ path }) => !NOT_IN_FOOTER.has(path)),
];
