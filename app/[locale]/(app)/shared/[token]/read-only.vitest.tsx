/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { TripDayState } from "@/lib/trip/live";
import SharedTripView from "./SharedTripView";

/**
 * The public trip page renders this view without the share token. Joining,
 * votes, Today's actions and expenses all go through the share link, which
 * belongs to the group it was sent to, so none of them may appear or call
 * out there. Sharing uses the public URL instead.
 */

const TOKEN = "11111111-2222-4333-8444-555555555555";
const SLUG = "lisbon-trip-abc123";
const PUBLIC_URL = `https://monkeytravel.app/trip/${SLUG}`;

const state = vi.hoisted(() => ({
  viewer: null as { id: string } | null,
  prefsSet: [] as Array<[string, string]>,
  // Props given to the view's lazily loaded components (rendered as nothing).
  lazyProps: [] as Array<Record<string, unknown>>,
  // Props given to the hero.
  hero: null as Record<string, unknown> | null,
  // Props given to the phone tab bar.
  tabBar: null as Record<string, unknown> | null,
  // The page's exchange rates, null until they load.
  rates: null as { base: string; rates: Record<string, number> } | null,
  // Where the router was sent.
  pushed: [] as string[],
  // The days the legs between stops go by public transport, as the view asked for them.
  transitDays: undefined as number[] | undefined,
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "en" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/dynamic", () => ({
  default: () => (props: Record<string, unknown>) => {
    state.lazyProps.push(props);
    return null;
  },
}));
vi.mock("@/lib/i18n/routing", () => ({
  useRouter: () => ({ push: (href: string) => state.pushed.push(href) }),
  Link: ({ href, children, onClick }: { href: string; children: ReactNode; onClick?: () => void }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/useCssVarHeight", () => ({ useCssVarHeight: () => {} }));
vi.mock("@/lib/analytics", () => ({ trackShareLinkClicked: () => {} }));
vi.mock("@/lib/i18n/activity-type", () => ({ useActivityTypeLabel: () => (type: string) => type }));
vi.mock("@/lib/trips/anonymous-claim-client", () => ({ readPendingClaim: async () => null, claimPendingTrip: async () => {} }));
vi.mock("@/lib/trips/claimed-trip-signal", () => ({ onClaimedTrip: () => () => {}, readClaimedTrip: () => null }));
vi.mock("@/lib/trip/useLiveTripState", () => ({ useLiveTripState: (initial: TripDayState) => initial }));
vi.mock("@/lib/participants/flag", () => ({ isLiveTripParticipantsEnabled: () => true }));
vi.mock("@/lib/platform/storage", () => ({
  prefs: {
    set: async (key: string, value: string) => {
      state.prefsSet.push([key, value]);
    },
    get: async () => null,
    remove: async () => {},
  },
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: state.viewer, loading: false }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ addToast: () => {} }) }));
vi.mock("@/lib/native/haptics", () => ({ hapticMedium: () => {}, hapticError: () => {} }));
vi.mock("@/hooks/useTravelDistances", () => ({
  useTravelDistances: (_days: unknown, options?: { transitDays?: number[] }) => {
    state.transitDays = options?.transitDays;
    return { travelData: new Map(), isLoading: false };
  },
  segmentBetween: () => undefined,
}));
vi.mock("@/lib/locale", () => ({
  useCurrency: () => ({
    convert: (value: number, currency: string) => ({ value, currency, formatted: `${value} ${currency}` }),
    format: (value: number, currency: string) => `${value} ${currency}`,
    preferredCurrency: "EUR",
    exchangeRates: state.rates,
  }),
}));
vi.mock("@/components/DestinationHero", () => ({
  default: (props: { children?: ReactNode }) => {
    state.hero = props;
    return <div>{props.children}</div>;
  },
}));
vi.mock("@/components/ErrorBoundary", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
vi.mock("@/components/ActivityCard", () => ({ default: () => <div data-testid="activity-card" /> }));
vi.mock("@/components/trip/BackpackerHostelCta", () => ({ default: () => null }));
vi.mock("@/components/trip/TodayPacking", () => ({ default: () => null }));
vi.mock("@/components/trip/TripPackingEssentials", () => ({ default: () => null }));
vi.mock("@/components/ui/DaySlider", () => ({ default: () => null }));
vi.mock("@/components/trip/TravelConnector", () => ({ default: () => null }));
vi.mock("@/components/trip/DaySummary", () => ({ default: () => null }));
vi.mock("@/components/ui/MobileBottomNav", () => ({
  default: (props: Record<string, unknown>) => {
    state.tabBar = props;
    return null;
  },
}));
vi.mock("@/components/trip/WhoIsGoingCard", () => ({ default: () => <div data-testid="who-is-going" /> }));
vi.mock("@/components/trip/ParticipantsBar", () => ({
  default: ({ shareToken }: { shareToken: string }) => <div data-testid="participants-bar" data-token={shareToken} />,
}));
vi.mock("@/components/trip/AnonymousActivityVoteBar", () => ({
  AnonymousActivityVoteBar: ({
    activityId,
    onVote,
  }: {
    activityId: string;
    onVote: (vote: { activityId: string; voteType: "up" | "down" | null }) => void;
  }) => (
    <div data-testid="vote-bar">
      <button onClick={() => onVote({ activityId, voteType: "up" })}>{`vote for ${activityId}`}</button>
    </div>
  ),
}));
vi.mock("@/components/trip/TodayView", () => ({
  default: ({ apiBase }: { apiBase?: string }) => <div data-testid="today-view" data-api-base={apiBase ?? "none"} />,
}));
vi.mock("@/components/ShareRow", () => ({ default: ({ url }: { url: string }) => <div data-testid="share-row" data-url={url} /> }));

const day = (isLive: boolean): TripDayState => ({
  phase: isLive ? "live" : "upcoming",
  isLive,
  dayNumber: 1,
  totalDays: 2,
  todayLocalDate: "2026-10-10",
  daysUntilStart: isLive ? 0 : 5,
  timeZone: "Europe/Lisbon",
  timeZoneSource: "stored",
});

const trip = {
  id: "trip-1",
  title: "Lisbon Trip",
  status: "planning",
  startDate: "2026-10-10",
  endDate: "2026-10-11",
  budget: null,
  itinerary: [
    {
      day_number: 1,
      date: "2026-10-10",
      theme: "Alfama",
      activities: [{ id: "a1", name: "Tram 28", type: "attraction", start_time: "09:00", duration_minutes: 60, description: "", location: "Alfama" }],
    },
  ] as never,
  meta: { destination: "Lisbon" },
};

let fetched: string[];
/** Bodies sent to /api/funnel-event. */
let funnel: Array<Record<string, unknown>>;

function renderView({
  token,
  live = false,
  isOwner = false,
  state,
  shown = trip,
  tabBar,
}: {
  token?: string;
  live?: boolean;
  isOwner?: boolean;
  state?: TripDayState;
  shown?: typeof trip;
  tabBar?: boolean;
}) {
  return render(
    <SharedTripView
      trip={shown}
      dateRange="Oct 10 – 11"
      viewSource={token ? "shared" : "public"}
      isOwner={isOwner}
      {...(tabBar === undefined ? {} : { tabBar })}
      liveState={state ?? day(live)}
      {...(token ? { shareToken: token } : { publicPage: { url: PUBLIC_URL } })}
    />,
  );
}

beforeEach(() => {
  state.viewer = null;
  state.prefsSet = [];
  state.lazyProps = [];
  state.tabBar = null;
  state.hero = null;
  state.pushed = [];
  fetched = [];
  funnel = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      fetched.push(String(url));
      if (String(url).endsWith("/vote")) {
        const body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ activity_id: body.activity_id, up: 1, down: 0, myVote: body.vote_type }), { status: 200 });
      }
      if (String(url) === "/api/funnel-event") funnel.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ tallies: {}, myVotes: {} }), { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Each test renders the whole view: give it room when the suite runs at once.
describe("the public page's view is read-only", { timeout: 20_000 }, () => {
  it("offers no way to join, vote or act for the group", async () => {
    renderView({});
    expect(screen.queryByTestId("participants-bar")).toBeNull();
    expect(screen.queryByTestId("vote-bar")).toBeNull();
    expect(screen.getByTestId("activity-card")).toBeTruthy();
    await waitFor(() => expect(fetched).toContain("/api/trips/trip-1/view"));
    expect(fetched.filter((url) => url.includes("/api/shared/"))).toEqual([]);
  });

  it("shows a live trip's Today without the group's routes", () => {
    renderView({ live: true });
    expect(screen.getByTestId("today-view").getAttribute("data-api-base")).toBe("none");
  });

  it("counts its exports as the public page's, and a share link's as the share link's", () => {
    const exportSurface = () => state.lazyProps.find((props) => "surface" in props)?.surface;
    renderView({});
    expect(exportSurface()).toBe("public_trip");
    cleanup();
    state.lazyProps = [];
    renderView({ token: TOKEN });
    expect(exportSurface()).toBe("shared_view");
  });

  it("offers sharing and planning their own, and no copy", () => {
    renderView({});
    const actions = screen.getByTestId("public-trip-actions");
    expect(within(actions).getByTestId("share-row")).toBeTruthy();
    expect(within(actions).queryByRole("button")).toBeNull();
    expect(within(actions).getByText("share.planLikeThis.short")).toBeTruthy();
  });

  it("shares the public URL", () => {
    renderView({});
    expect(screen.getByTestId("share-row").getAttribute("data-url")).toBe(PUBLIC_URL);
  });

  it("does not mark a signed-out visitor as a guest who may have joined or paid", async () => {
    renderView({});
    await waitFor(() => expect(fetched).toContain("/api/trips/trip-1/view"));
    expect(state.prefsSet).toEqual([]);
  });

  it("still shows the owner who is going", () => {
    renderView({ isOwner: true });
    expect(screen.getByTestId("who-is-going")).toBeTruthy();
    expect(screen.queryByTestId("participants-bar")).toBeNull();
  });
});

describe("the share link keeps the group's controls", { timeout: 20_000 }, () => {
  it("joins and votes through the token", async () => {
    renderView({ token: TOKEN });
    expect(screen.getByTestId("participants-bar").getAttribute("data-token")).toBe(TOKEN);
    expect(screen.getByTestId("vote-bar")).toBeTruthy();
    expect(screen.queryByTestId("share-row")).toBeNull();
    await waitFor(() => expect(fetched).toContain(`/api/shared/${TOKEN}/votes`));
  });

  it("acts on Today through the share link's routes", () => {
    renderView({ token: TOKEN, live: true });
    expect(screen.getByTestId("today-view").getAttribute("data-api-base")).toBe(`/api/shared/${TOKEN}`);
  });
});

describe("the legs between stops", { timeout: 20_000 }, () => {
  it("go by public transport in a city visitors get around that way, unless the owner drives", () => {
    renderView({});
    expect(state.transitDays).toEqual([1]);
    cleanup();
    renderView({ shown: { ...trip, meta: { destination: "Lisbon", getting_around: "car" } as typeof trip.meta } });
    expect(state.transitDays).toEqual([]);
  });

  it("go by public transport where the owner takes it, off the list too", () => {
    renderView({ shown: { ...trip, meta: { destination: "Ubud, Indonesia", getting_around: "transit" } as typeof trip.meta } });
    expect(state.transitDays).toEqual([1]);
  });
});

describe("the page's header", { timeout: 20_000 }, () => {
  // The hero (title, dates, badges) is a landmark a screen reader can jump to.
  it.each([["a share link", "tok-1"], ["the public page", undefined]])("holds the trip's hero on %s", (_page, token) => {
    renderView({ token });
    expect(within(screen.getByRole("banner")).getByText("shared.sharedTrip")).toBeTruthy();
  });

  // The estimate saved with the plan never moves after a change; the plan's own
  // stops do, and they are what the assistant quotes.
  it("totals the plan's stops, per person, not the estimate saved with it", () => {
    const priced = {
      ...trip,
      budget: { total: 10224, currency: "EUR" },
      itinerary: [
        {
          day_number: 1,
          date: "2026-10-10",
          theme: "Alfama",
          activities: [
            { id: "a1", name: "Tram 28", type: "attraction", start_time: "09:00", duration_minutes: 60, description: "", location: "Alfama", estimated_cost: { amount: 3, currency: "EUR" } },
            { id: "a2", name: "Fado dinner", type: "restaurant", start_time: "20:00", duration_minutes: 120, description: "", location: "Alfama", estimated_cost: { amount: 50, currency: "EUR" } },
          ],
        },
      ] as never,
    } as unknown as typeof trip;
    renderView({ shown: priced });
    expect(state.hero?.budget).toEqual({ total: 53, currency: "EUR" });
    expect(state.hero?.budgetNote).toBe("tripTotal.perPerson");
    expect(state.hero?.budgetHint).toBe("tripTotal.hint");
  });

  describe("a plan whose stops are priced in two currencies", () => {
    const twoCurrencies = {
      ...trip,
      budget: { total: 900, currency: "USD" },
      itinerary: [
        {
          day_number: 1,
          date: "2026-10-10",
          theme: "Cape Town",
          activities: [
            { id: "a1", name: "Table Mountain cableway", type: "attraction", start_time: "09:00", duration_minutes: 120, description: "", location: "Cape Town", estimated_cost: { amount: 30, currency: "USD" } },
            { id: "a2", name: "Gold Restaurant", type: "restaurant", start_time: "19:00", duration_minutes: 120, description: "", location: "Cape Town", estimated_cost: { amount: 400, currency: "ZAR" } },
          ],
        },
      ] as never,
    } as unknown as typeof trip;

    it("totals each stop converted at the page's rates, never the bare numbers added", () => {
      state.rates = { base: "EUR", rates: { USD: 1.2, ZAR: 20 } };
      renderView({ shown: twoCurrencies });
      // 400 rand is 20 euros, which is 24 dollars: 54 dollars, not 430.
      expect(state.hero?.budget).toEqual({ total: 54, currency: "USD" });
      state.rates = null;
    });

    it("shows no total until the rates load, rather than a wrong one", () => {
      state.rates = null;
      renderView({ shown: twoCurrencies });
      expect(state.hero?.budget).toBeUndefined();
    });
  });

  // The trip is someone else's, whoever looks at it.
  it.each([["a share link", "tok-1"], ["the public page", undefined]])("lights no tab of the phone tab bar on %s", (_page, token) => {
    renderView({ token });
    expect(state.tabBar?.activePage).toBe("shared-trip");
  });

  // A friend who opens a share link signed out has no trips or profile here, and none of them pressed the bar.
  it("leaves the phone tab bar out when the page says so, as for someone signed out on a share link", () => {
    renderView({ token: "tok-1", tabBar: false });
    expect(state.tabBar).toBeNull();
  });

  // Two arrows stood on the page: the hero's went back, and did nothing for a link opened from a chat; one in the
  // controls row went home.
  it("has one Back, the hero's: to the page before, or home when the visit began here", () => {
    renderView({ token: "tok-1" });
    expect(screen.queryByText("buttons.back")).toBeNull();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const length = vi.spyOn(window.history, "length", "get");
    const onBack = state.hero?.onBack as () => void;

    length.mockReturnValue(1);
    onBack();
    expect(state.pushed).toEqual(["/"]);
    expect(back).not.toHaveBeenCalled();

    length.mockReturnValue(3);
    onBack();
    expect(back).toHaveBeenCalledTimes(1);
    expect(state.pushed).toEqual(["/"]);
    back.mockRestore();
    length.mockRestore();
  });

  it("shows no total for a plan that prices nothing", () => {
    renderView({ shown: { ...trip, budget: { total: 900, currency: "EUR" } } as unknown as typeof trip });
    expect(state.hero?.budget).toBeUndefined();
  });
});

describe("what the end of the page asks", { timeout: 20_000 }, () => {
  const linkFor = (text: string, scope: HTMLElement) => within(scope).getByText(text).closest("a")?.getAttribute("href");
  const tramDay = (n: number) => ({ ...(trip.itinerary as unknown as Record<string, unknown>[])[0], day_number: n });

  it("asks the share link's reader to come, with the plan by email, and keeps planning their own as an aside", () => {
    renderView({ token: TOKEN });
    const footer = screen.getByTestId("recipient-footer-cta");
    expect(within(footer).getByTestId("plan-by-email")).toBeTruthy();
    expect(within(footer).getByText("share.participants.planOwnLead")).toBeTruthy();
    expect(linkFor("share.savedHero.planOwnButton", footer)).toBe("/trips/new?destination=Lisbon");
  });

  it("stops asking once the trip is over", () => {
    renderView({ token: TOKEN, state: { ...day(false), phase: "past", daysUntilStart: -3 } });
    expect(screen.queryByTestId("plan-by-email")).toBeNull();
  });

  it("offers the public page's reader a trip like this one, the same place and length, at the top and the end", () => {
    renderView({});
    const likeThis = "/trips/new?destination=Lisbon&days=1&from=trip";
    expect(linkFor("share.planLikeThis.short", screen.getByTestId("public-trip-actions"))).toBe(likeThis);
    const footer = screen.getByTestId("recipient-footer-cta");
    expect(within(footer).getByText("share.planLikeThis.lead")).toBeTruthy();
    expect(linkFor("share.planLikeThis.button", footer)).toBe(likeThis);
    expect(within(footer).queryByTestId("plan-by-email")).toBeNull();
  });

  it("leaves the length out where the wizard can't take it: a route of cities, or more than 14 days", () => {
    renderView({ shown: { ...trip, meta: { destination: "Porto & Lisbon" } } });
    expect(linkFor("share.planLikeThis.short", screen.getByTestId("public-trip-actions"))).toBe(
      "/trips/new?destination=Porto+%26+Lisbon",
    );
    cleanup();
    renderView({ shown: { ...trip, itinerary: Array.from({ length: 15 }, (_, i) => tramDay(i + 1)) as never } });
    expect(linkFor("share.planLikeThis.short", screen.getByTestId("public-trip-actions"))).toBe("/trips/new?destination=Lisbon");
    expect(within(screen.getByTestId("recipient-footer-cta")).getByText("share.savedHero.planOwnButton")).toBeTruthy();
  });
});

describe("after a guest votes", { timeout: 20_000 }, () => {
  it("offers a plan of their own once, under the activity they voted on, and says which button it was", async () => {
    renderView({ token: TOKEN });
    expect(screen.queryByTestId("after-vote-plan-own")).toBeNull();
    fireEvent.click(screen.getByText("vote for a1"));
    const nudge = await screen.findByTestId("after-vote-plan-own");
    expect(within(nudge).getByText("shared.vote.afterVote.cta").closest("a")?.getAttribute("href")).toBe("/trips/new?destination=Lisbon");
    fireEvent.click(within(nudge).getByText("shared.vote.afterVote.cta"));
    expect(funnel).toEqual([expect.objectContaining({ event_type: "plan_own_clicked", trip_id: "trip-1", surface: "after_vote" })]);

    // Closed, it stays closed for the rest of the visit, however much they vote.
    fireEvent.click(within(nudge).getByLabelText("buttons.close"));
    expect(screen.queryByTestId("after-vote-plan-own")).toBeNull();
    fireEvent.click(screen.getByText("vote for a1"));
    await waitFor(() => expect(fetched.filter((u) => u.endsWith("/vote"))).toHaveLength(2));
    expect(screen.queryByTestId("after-vote-plan-own")).toBeNull();
  });

  it("does not offer it to the trip's owner", async () => {
    renderView({ token: TOKEN, isOwner: true });
    fireEvent.click(screen.getByText("vote for a1"));
    await waitFor(() => expect(fetched.some((u) => u.endsWith("/vote"))).toBe(true));
    expect(screen.queryByTestId("after-vote-plan-own")).toBeNull();
  });

  it("names each plan-own button in its click", () => {
    renderView({});
    fireEvent.click(within(screen.getByTestId("public-trip-actions")).getByText("share.planLikeThis.short"));
    fireEvent.click(within(screen.getByTestId("recipient-footer-cta")).getByText("share.planLikeThis.button"));
    fireEvent.click(screen.getByText("share.savedHero.planOwnButtonGeneric"));
    cleanup();
    renderView({ token: TOKEN });
    fireEvent.click(within(screen.getByTestId("recipient-footer-cta")).getByText("share.savedHero.planOwnButton"));
    expect(funnel.map((e) => e.surface)).toEqual(["public_top", "public_footer", "page_footer", "shared_footer"]);
  });
});
