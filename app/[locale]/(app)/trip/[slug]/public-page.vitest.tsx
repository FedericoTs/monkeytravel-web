// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { isValidElement } from "react";

/**
 * The public trip page is open to anyone, so the share token, which is the
 * share link's access to the group, must not reach anything it renders: the
 * view's props, the JSON-LD or the metadata. The page is rendered on the
 * server here and every string in the result is searched for the token.
 */

const TOKEN = "11111111-2222-4333-8444-555555555555";
const SLUG = "lisbon-trip-abc123";

// A row as select("*") returns it, share token included: whatever the page
// selects, nothing it renders may carry the token.
const ROW = {
  id: "trip-1",
  user_id: "owner-1",
  title: "Lisbon Trip",
  description: "Three days of trams and tiles",
  status: "planning",
  start_date: "2026-10-09",
  end_date: "2026-10-11",
  tags: ["food"],
  budget: { total: 500, currency: "EUR" },
  itinerary: [
    {
      day_number: 1,
      date: "2026-10-09",
      theme: "Alfama",
      activities: [{ id: "a1", name: "Tram 28", type: "attraction", start_time: "09:00", duration_minutes: 60, description: "", location: "Alfama" }],
    },
  ],
  trip_meta: { destination: "Lisbon", locale: "en", timezone: "Europe/Lisbon" },
  packing_list: [],
  cover_image_url: null,
  shared_at: "2026-10-01T00:00:00Z",
  visibility: "public",
  is_hidden: false,
  public_slug: SLUG,
  like_count: 1,
  save_count: 0,
  fork_count: 0,
  deleted_at: null,
  share_token: TOKEN,
};

/** The row the database answers with; a test may swap it. */
let row: Record<string, unknown> = ROW;
const selects: Record<string, string[]> = {};
/** Whether the database refuses the trips read. */
let tripsRefused = false;
const AUTHOR = { data: { username: "traveller", display_name: "Traveller", avatar_url: null, bio: null, privacy_settings: {} }, error: null };
/** The author read, so a test can hold its answer back. */
let authorRead: () => Promise<unknown>;
const refreshTripItinerary = vi.fn(async (days: unknown) => days);

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: (cols: string) => {
          (selects[table] ??= []).push(cols);
          return q;
        },
        eq: () => q,
        is: () => q,
        maybeSingle: async () =>
          table === "trips"
            ? tripsRefused
              ? { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
              : { data: { ...row }, error: null }
            : authorRead(),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ signedInUserId: async () => null }));
vi.mock("@/lib/places/refreshItineraryPhotos", () => ({ refreshTripItinerary: (days: unknown) => refreshTripItinerary(days) }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("../../shared/[token]/SharedTripView", () => ({ default: function SharedTripView() { return null; } }));
vi.mock("@/components/explore/TripEngagementSection", () => ({ default: function TripEngagementSection() { return null; } }));

const { default: PublicTripPage, generateMetadata } = await import("./page");
const params = Promise.resolve({ locale: "en", slug: SLUG });

/** Every string reachable from a rendered tree: element props, nested elements, objects, arrays. */
function strings(node: unknown, seen = new Set<unknown>()): string[] {
  if (typeof node === "string") return [node];
  if (node === null || typeof node !== "object" || seen.has(node)) return [];
  seen.add(node);
  if (isValidElement(node)) return strings(node.props, seen);
  return Object.values(node as Record<string, unknown>).flatMap((value) => strings(value, seen));
}

function findView(node: unknown): Record<string, unknown> | null {
  if (Array.isArray(node)) return node.map(findView).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  const props = node.props as Record<string, unknown>;
  if (typeof node.type === "function" && node.type.name === "SharedTripView") return props;
  return findView(props.children);
}

beforeEach(() => {
  row = ROW;
  for (const key of Object.keys(selects)) delete selects[key];
  tripsRefused = false;
  authorRead = async () => AUTHOR;
  refreshTripItinerary.mockClear();
});

// One database read used to wait for the one before it: the trip, its author,
// then the photos. Only the trip has to come first.
describe("the public trip page's reads", () => {
  it("names the page from the trip alone, without reading its author", async () => {
    const metadata = await generateMetadata({ params });
    expect(metadata.title).toBeTruthy();
    expect(selects.users).toBeUndefined();
  });

  it("refreshes the photos while the author is being read, and still names the author", async () => {
    let answerAuthor: (answer: unknown) => void = () => {};
    authorRead = () => new Promise((resolve) => (answerAuthor = resolve));
    const page = PublicTripPage({ params });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(selects.users).toHaveLength(1);
    expect(refreshTripItinerary).toHaveBeenCalledTimes(1);
    answerAuthor(AUTHOR);
    expect(strings(await page).join(" ")).toContain("/creator/traveller");
  });

  it("names no author whose profile is private", async () => {
    authorRead = async () => ({ data: { ...AUTHOR.data, privacy_settings: { privateProfile: true } }, error: null });
    const tree = await PublicTripPage({ params });
    expect(findView(tree)).toBeTruthy();
    expect(strings(tree).join(" ")).not.toContain("/creator/");
  });

  it("shows the trip without a byline when its author can't be read", async () => {
    authorRead = async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    const tree = await PublicTripPage({ params });
    expect(findView(tree)).toBeTruthy();
    expect(strings(tree).join(" ")).not.toContain("/creator/");
  });
});

// A trip published before the list of closing days held its places said nothing of them on the day they are shut.
describe("the closures on the trip", () => {
  it("are said from the list as it is now", async () => {
    // Monday 14 and Tuesday 15 December 2026: the Louvre shuts on Tuesdays.
    row = {
      ...ROW,
      start_date: "2026-12-14",
      end_date: "2026-12-15",
      trip_meta: { destination: "Paris", locale: "en", timezone: "Europe/Paris" },
      itinerary: [
        { day_number: 1, date: "2026-12-14", theme: "Louvre", activities: [{ id: "a1", name: "Louvre Museum", type: "museum", start_time: "10:00" }] },
        { day_number: 2, date: "2026-12-15", theme: "Marais", activities: [] },
      ],
    };
    const view = findView(await PublicTripPage({ params }));
    const shown = view?.trip as { itinerary: Array<{ activities: object[] }> };
    expect(shown.itinerary[0].activities[0]).toHaveProperty("closing", {
      dates: ["2026-12-15"],
      source: "https://www.louvre.fr/en/visit/hours-admission",
    });
  });
});

describe("the public trip page holds no share token", () => {
  it("reads only public-safe trip columns", async () => {
    await PublicTripPage({ params });
    expect(selects.trips).toHaveLength(1);
    expect(selects.trips[0]).not.toBe("*");
    expect(selects.trips[0].split(",").map((c) => c.trim())).not.toContain("share_token");
  });

  it("renders the view read-only, sharing by the public URL", async () => {
    const view = findView(await PublicTripPage({ params }));
    expect(view).not.toBeNull();
    expect(view).not.toHaveProperty("shareToken");
    expect(view!.publicPage).toEqual({ url: `https://monkeytravel.app/trip/${SLUG}` });
  });

  it("puts the token nowhere in what it renders", async () => {
    const found = strings(await PublicTripPage({ params })).filter((s) => s.includes(TOKEN));
    expect(found).toEqual([]);
  });

  it("puts the token nowhere in its metadata", async () => {
    const metadata = await generateMetadata({ params });
    expect(JSON.stringify(metadata)).not.toContain(TOKEN);
  });
});

describe("a published trip the database couldn't read", () => {
  // A 404 tells search engines the page is gone; the error page is a 5xx, which they retry.
  it("goes to the error page, not a 404", async () => {
    tripsRefused = true;
    await expect(PublicTripPage({ params: Promise.resolve({ locale: "en", slug: "refused-trip-abc123" }) })).rejects.toMatchObject({ code: "57014" });
  });
});

describe("the snippet a search shows", () => {
  const day = (n: number, theme: string | undefined) => ({ ...ROW.itinerary[0], day_number: n, theme });

  it("says what the searcher gets: the trip's days by their themes", async () => {
    row = { ...ROW, itinerary: [day(1, "Alfama and the castle"), day(2, "Belém"), day(3, "Sintra")] };
    const { description } = await generateMetadata({ params });
    expect(description).toContain("metaDescriptionDays");
    expect(description).toContain("Alfama and the castle; Belém; Sintra");
    expect(description).not.toContain("Three days of trams and tiles");
  });

  it("names at most four days", async () => {
    row = { ...ROW, itinerary: ["Alfama", "Belém", "Sintra", "Cascais", "Évora", "Óbidos"].map((theme, i) => day(i + 1, theme)) };
    const { description } = await generateMetadata({ params });
    expect(description).toContain("Alfama; Belém; Sintra; Cascais");
    expect(description).not.toContain("Évora");
  });

  it("stays within what Google shows when the themes are long", async () => {
    const long = Array.from({ length: 4 }, (_, i) => day(i + 1, `Day ${i + 1} through the old town's longest lanes and markets`));
    row = { ...ROW, itinerary: long };
    const { description } = await generateMetadata({ params });
    expect(String(description).length).toBeLessThanOrEqual(155);
    expect(String(description).endsWith("…")).toBe(true);
  });

  it("keeps the trip's own words when no day has a theme", async () => {
    row = { ...ROW, itinerary: [day(1, undefined), day(2, "  ")] };
    const { description } = await generateMetadata({ params });
    expect(description).toBe("Three days of trams and tiles");
  });
});
