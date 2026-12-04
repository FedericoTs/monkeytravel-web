/** @vitest-environment node */
/**
 * A planner page opens the planner set up for the trip it is about: someone who searched for a family trip planner
 * starts with Family chosen under "Who's coming?" (and the children's ages under it), not a blank planner that asks
 * again. The pages are asserted against their source: rendering one is a whole server page for two links.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { FOOTER_PLANNERS, NOT_IN_FOOTER, PLANNER_PAGES, PLANNER_PAGE_LINKS, plannerPageLink } from "./planner-pages";
import { isChosenTripIntent, linkedOccasion } from "@/lib/wizard/answers";
import { ROUTE_OFFER_MIN_DAYS, routeOfferAsk } from "@/lib/wizard/route-offer";
import { MAX_TRIP_DAYS, MAX_TRIP_DAYS_MULTI } from "@/lib/trips/request-limits";
import { asksToDriveTheRoute } from "@/lib/ai/assistant/drive-rides";
import { knownClosingFor, saidShut } from "@/lib/ai/known-closings";
import type { ItineraryDay } from "@/types";

const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), "utf8").replace(/\r/g, "");
const pageSource = (path: string) => read("app", "[locale]", path.slice(1), "page.tsx");
const linkOf = (path: keyof typeof PLANNER_PAGE_LINKS) => new URL(PLANNER_PAGE_LINKS[path], "https://monkeytravel.app");

describe("a planner page's buttons", () => {
  it.each([
    ["/family-trip-planner", "family"],
    ["/solo-trip-planner", "solo"],
    ["/group-trip-planner", "group"],
  ] as const)("on %s open the planner with %s chosen under Who's coming?", (path, who) => {
    const link = linkOf(path);
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("who")).toBe(who);
    expect(isChosenTripIntent(link.searchParams.get("who"))).toBe(true);
  });

  it("on the honeymoon page open it with Couple chosen and Honeymoon as the special trip", () => {
    const link = linkOf("/honeymoon-planner");
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("who")).toBe("couple");
    expect(link.searchParams.get("occasion")).toBe("honeymoon");
    // The planner keeps the special trip only when who's coming is offered it.
    expect(linkedOccasion(link.searchParams.get("who"), link.searchParams.get("occasion"))).toBe("honeymoon");
  });

  it("on the Japan page open it with Japan as the destination, typed so it is offered a route", () => {
    const link = linkOf("/japan-trip-planner");
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("destination")).toBe("Japan");
    expect(link.searchParams.get("from")).toBe("planner");
    // A destination from the link is typed text, not a picked suggestion: from five days it gets the route offer.
    const state = { enabled: true, multiCityMode: false, destination: "Japan", destinationProblem: null, picked: false };
    expect(routeOfferAsk({ ...state, startDate: "2027-04-01", endDate: "2027-04-05" })).toEqual({ place: "Japan", days: 5 });
    expect(routeOfferAsk({ ...state, startDate: "2027-04-01", endDate: "2027-04-04" })).toBeNull();
  });

  it("on the Italy page open it with Italy as the destination, typed so it is offered a route", () => {
    const link = linkOf("/italy-trip-planner");
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("destination")).toBe("Italy");
    expect(link.searchParams.get("from")).toBe("planner");
    const state = { enabled: true, multiCityMode: false, destination: "Italy", destinationProblem: null, picked: false };
    expect(routeOfferAsk({ ...state, startDate: "2027-05-10", endDate: "2027-05-14" })).toEqual({ place: "Italy", days: 5 });
    expect(routeOfferAsk({ ...state, startDate: "2027-05-10", endDate: "2027-05-13" })).toBeNull();
  });

  it("on the budget page open it on the budget level, named as a planner page's link", () => {
    const link = linkOf("/budget-trip-planner");
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("budget")).toBe("budget");
    expect(link.searchParams.get("from")).toBe("planner");
  });

  it.each(Object.keys(PLANNER_PAGE_LINKS))("on %s both go there, the one at the top and the one at the end", (path) => {
    const src = pageSource(path);
    // The link itself, or the same link with the place named in the page's language (plannerPageLink).
    const href = `(?:PLANNER_PAGE_LINKS\\["${path}"\\]|plannerPageLink\\("${path}", locale\\))`;
    expect(src).toMatch(new RegExp(`<LandingHero [^>]*ctaHref=\\{${href}\\}`));
    expect(src).toMatch(new RegExp(`<LandingFinalCta [^>]*ctaHref=\\{${href}\\}`));
  });

  it("reach a planner that keeps who's coming from its link", () => {
    const wizard = read("app", "[locale]", "(app)", "trips", "new", "NewTripWizard.tsx");
    expect(wizard).toContain('const who = searchParams?.get("who");\n    return isChosenTripIntent(who) ? who : "unspecified";');
  });

  it("reach a planner that keeps the special trip from its link", () => {
    const wizard = read("app", "[locale]", "(app)", "trips", "new", "NewTripWizard.tsx");
    expect(wizard).toContain('useState<Occasion | null>(() =>\n    linkedOccasion(searchParams?.get("who"), searchParams?.get("occasion"))\n  );');
  });
});

describe("every planner page", () => {
  // They are built ahead (static), and the build's own check and the middleware's page hashes both read this list:
  // a page missing from it fails only a full build, which the local checks don't run.
  it.each(PLANNER_PAGES.map(({ path }) => path))("%s is on the list of pages built ahead", (path) => {
    const listed: string[] = JSON.parse(read("lib", "security", "static-routes.json"));
    expect(listed).toContain(`/[locale]${path}`);
  });
});

describe("the honeymoon page", () => {
  it("is in the sitemap's list and out of the footer, which a new page joins in a change of its own", () => {
    expect(PLANNER_PAGES.map(({ path }) => path)).toContain("/honeymoon-planner");
    expect(FOOTER_PLANNERS.map(({ path }) => path)).not.toContain("/honeymoon-planner");
    expect(NOT_IN_FOOTER.has("/honeymoon-planner")).toBe(true);
  });

  it.each(["en", "es", "it", "pt"])("in %s names the planner's own answers for a couple's honeymoon", (locale) => {
    const page = JSON.parse(read("messages", locale, "honeymoonPlanner.json"));
    const step1 = JSON.parse(read("messages", locale, "trips.json")).wizard.step1;
    const whereItIsChosen = [page.whatIs.product, page.howItWorks.steps.step1.description];
    for (const line of whereItIsChosen) {
      expect(line).toContain(step1.whosComing);
      expect(line).toContain(step1.couple);
      expect(line).toContain(step1.occasion.label);
      expect(line).toContain(step1.occasion.honeymoon);
    }
    // The other two special trips, by the names the planner gives them.
    expect(page.faq.items.otherOccasions.answer).toContain(step1.occasion.anniversary);
    expect(page.faq.items.otherOccasions.answer).toContain(step1.occasion.birthday);
  });
});

describe("a page's link in the page's own language", () => {
  it.each([
    ["en", "Japan"],
    ["es", "Japón"],
    ["it", "Giappone"],
    ["pt", "Japão"],
  ])("on the %s Japan page names the country as %s, so the planner greets them in their language", (locale, name) => {
    const link = new URL(plannerPageLink("/japan-trip-planner", locale), "https://monkeytravel.app");
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("destination")).toBe(name);
    expect(link.searchParams.get("from")).toBe("planner");
  });

  it.each([
    ["en", "Italy"],
    ["es", "Italia"],
    ["it", "Italia"],
    ["pt", "Itália"],
  ])("on the %s Italy page names the country as %s", (locale, name) => {
    const link = new URL(plannerPageLink("/italy-trip-planner", locale), "https://monkeytravel.app");
    expect(link.pathname).toBe("/trips/new");
    expect(link.searchParams.get("destination")).toBe(name);
    expect(link.searchParams.get("from")).toBe("planner");
  });

  it("falls back to the English name in a language it doesn't know, and leaves every other page's link as it is", () => {
    expect(new URL(plannerPageLink("/japan-trip-planner", "de"), "https://monkeytravel.app").searchParams.get("destination")).toBe("Japan");
    expect(new URL(plannerPageLink("/italy-trip-planner", "de"), "https://monkeytravel.app").searchParams.get("destination")).toBe("Italy");
    for (const path of Object.keys(PLANNER_PAGE_LINKS) as (keyof typeof PLANNER_PAGE_LINKS)[]) {
      if (path === "/japan-trip-planner" || path === "/italy-trip-planner") continue;
      for (const locale of ["en", "es", "it", "pt"]) expect(plannerPageLink(path, locale), `${path} ${locale}`).toBe(PLANNER_PAGE_LINKS[path]);
    }
  });

  it("is the one the Japan page's two buttons use", () => {
    const src = pageSource("/japan-trip-planner");
    expect(src).toMatch(/<LandingHero [^>]*ctaHref=\{plannerPageLink\("\/japan-trip-planner", locale\)\}/);
    expect(src).toMatch(/<LandingFinalCta [^>]*ctaHref=\{plannerPageLink\("\/japan-trip-planner", locale\)\}/);
  });
});

describe("the Japan page", () => {
  it.each(["en", "es", "it", "pt"])("in %s gives the route's start and the trips' lengths the planner keeps to", (locale) => {
    const page = JSON.parse(read("messages", locale, "japanTripPlanner.json"));
    // "From 5 days": the route offer's own threshold, in every place the page says it.
    const fromDays = [page.whatIs.product, page.features.items.route.description, page.howItWorks.steps.step1.description, page.faq.items.route.answer];
    for (const line of fromDays) expect(line).toContain(String(ROUTE_OFFER_MIN_DAYS));
    expect(page.faq.items.route.answer).toContain(String(MAX_TRIP_DAYS_MULTI));
    expect(page.faq.items.route.answer).toContain(String(MAX_TRIP_DAYS));
  });

  it("is in the sitemap's list and out of the footer, like the honeymoon page", () => {
    expect(PLANNER_PAGES.map(({ path }) => path)).toContain("/japan-trip-planner");
    expect(FOOTER_PLANNERS.map(({ path }) => path)).not.toContain("/japan-trip-planner");
  });
});

describe("the Italy page", () => {
  const page = (locale: string) => JSON.parse(read("messages", locale, "italyTripPlanner.json"));

  it("is the one whose two buttons use the link in the page's language", () => {
    const src = pageSource("/italy-trip-planner");
    expect(src).toMatch(/<LandingHero [^>]*ctaHref=\{plannerPageLink\("\/italy-trip-planner", locale\)\}/);
    expect(src).toMatch(/<LandingFinalCta [^>]*ctaHref=\{plannerPageLink\("\/italy-trip-planner", locale\)\}/);
  });

  it.each(["en", "es", "it", "pt"])("in %s gives the route's start and the trips' lengths the planner keeps to", (locale) => {
    const p = page(locale);
    const fromDays = [p.whatIs.product, p.features.items.route.description, p.howItWorks.steps.step1.description, p.faq.items.route.answer];
    for (const line of fromDays) expect(line).toContain(String(ROUTE_OFFER_MIN_DAYS));
    expect(p.faq.items.route.answer).toContain(String(MAX_TRIP_DAYS_MULTI));
    expect(p.faq.items.route.answer).toContain(String(MAX_TRIP_DAYS));
  });

  it.each(["en", "es", "it", "pt"])("in %s quotes a car ask the assistant turns into drives for the whole route", (locale) => {
    const answer: string = page(locale).faq.items.byCar.answer;
    const quoted = /“([^”]+)”/.exec(answer)?.[1];
    expect(quoted, answer).toBeTruthy();
    const route = [{ city: "Rome" }, { city: "Florence" }, { city: "Venice" }] as unknown as ItineraryDay[];
    expect(asksToDriveTheRoute(quoted!, route)).toBe(true);
  });

  // What the page says is shut is what the list of checked places says (lib/ai/known-closings.ts): if a place's own
  // page changes and the list with it, this fails until the page's words follow.
  it.each([
    ["Uffizi Gallery", "Florence, Italy"],
    ["Galleria dell'Accademia", "Florence, Italy"],
    ["Borghese Gallery", "Rome, Italy"],
    ["The Last Supper", "Milan, Italy"],
  ])("names %s as shut on Mondays, as the list does", (name, destination) => {
    const entry = knownClosingFor(name, destination);
    expect(entry, name).toBeDefined();
    expect(saidShut(entry!, "2027-01-11")).toBe(true); // a Monday
    expect(saidShut(entry!, "2027-01-12")).toBe(false); // the Tuesday after
  });

  it("names the Vatican Museums as shut on Sundays but the last of the month, and on 8 December, as the list does", () => {
    const entry = knownClosingFor("Vatican Museums", "Rome, Italy");
    expect(entry).toBeDefined();
    expect(saidShut(entry!, "2027-01-10")).toBe(true); // a Sunday
    expect(saidShut(entry!, "2027-01-31")).toBe(false); // the month's last Sunday
    expect(saidShut(entry!, "2026-12-08")).toBe(true);
    for (const locale of ["en", "es", "it", "pt"]) {
      const p = page(locale);
      for (const line of [p.whatIs.distinguish, p.features.items.vatican.description, p.whatIs.example]) {
        expect(line, `${locale}: ${line}`).toMatch(/Vatican|Vaticano/);
      }
    }
  });

  it("is in the sitemap's list and out of the footer, like the Japan page", () => {
    expect(PLANNER_PAGES.map(({ path }) => path)).toContain("/italy-trip-planner");
    expect(FOOTER_PLANNERS.map(({ path }) => path)).not.toContain("/italy-trip-planner");
  });
});

describe("the honeymoon page's lengths", () => {
  it.each(["en", "es", "it", "pt"])("in %s are the ones the planner keeps to", (locale) => {
    const page = JSON.parse(read("messages", locale, "honeymoonPlanner.json"));
    expect(page.faq.items.route.answer).toContain(String(MAX_TRIP_DAYS_MULTI));
    expect(page.faq.items.route.answer).toContain(String(MAX_TRIP_DAYS));
  });
});

describe("the family page", () => {
  it.each(["en", "es", "it", "pt"])("in %s says the children's ages are asked under Who's coming?, not typed in step 2", (locale) => {
    const page = JSON.parse(read("messages", locale, "familyTripPlanner.json"));
    const wizard = JSON.parse(read("messages", locale, "trips.json")).wizard.step1;
    const whereAgesAre = [
      page.howItWorks.steps.step1.description,
      page.faq.items.whatAges.answer,
      page.features.items.ageAppropriate.description,
    ];
    for (const line of whereAgesAre) expect(line).toContain(wizard.whosComing);
    // The old way in: step 2's Customize, where the ages were typed by hand.
    for (const line of whereAgesAre) expect(line).not.toMatch(/Customize|Personaliza|Personalizza|Personalize/);
  });
});
