// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createServerClient } from "@supabase/ssr";

/**
 * Who gets the trip editor at /trips/[id].
 *
 * Members always get the editor, even once the trip has a share_token (the
 * share-link redirect must not send them to the read-only /shared view, where
 * they could never edit it again). A non-member of a public
 * trip goes to its public page, never to the share link, which lets its
 * holder join the group. The real page runs against a fake Supabase that
 * applies the same visibility and the column grant (no share_token, no *).
 */

const TRIP = "trip-1";
const OWNER = "owner-1";
const TOKEN = "tok-abc";
const SLUG = "lisbon-trip-abc123";

class Redirect extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
class NotFound extends Error {}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
  notFound: () => {
    throw new NotFound("not found");
  },
}));
vi.mock("./TripDetailClient", () => ({ default: () => null }));
vi.mock("@/components/explore/TripEngagementSection", () => ({ default: () => null }));
vi.mock("@/lib/places/refreshItineraryPhotos", () => ({ refreshTripItinerary: async (x: unknown) => x }));
// Whether /explore is switched on.
const flags = vi.hoisted(() => ({ explore: false }));
vi.mock("@/lib/explore/flag", () => ({ isExploreUgcEnabled: () => flags.explore }));
// What the visitor's browser says of itself.
const request = vi.hoisted(() => ({ headers: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ has: () => false }),
  headers: async () => ({ get: (name: string) => request.headers[name.toLowerCase()] ?? null }),
}));
// What the service role reads of the invites sent for this trip, and what it asked for.
const invites = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  error: null as { message: string } | null,
  asked: {} as Record<string, unknown>,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      invites.asked = { table };
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          invites.asked[column] = value;
          return chain;
        },
        then: (resolve: (value: unknown) => unknown) => resolve({ data: invites.error ? null : invites.rows, error: invites.error }),
      };
      return chain;
    },
  }),
}));

type World = {
  user: string | null;
  collaborators: Record<string, string>; // user id -> role
  shareToken: string | null;
  publicSlug?: string | null;
  visibility: "private" | "public";
  isHidden?: boolean;
  displayName?: string | null; // the viewer's public.users.display_name
  preferences?: unknown; // the viewer's public.users.preferences
  tripMeta?: Record<string, unknown>;
  itinerary?: unknown[];
  endDate?: string;
  refusing?: "trips" | "trip_collaborators" | "users"; // a table whose reads the database refuses
};
let world: World;
let lastByline: string | undefined;
let lastPlacesToEatDue: boolean | undefined;
let lastMapOpen: boolean | undefined;
let lastItinerary: Array<{ activities: object[] }> | undefined;
let lastExploreBar: unknown;
// Held open to see what the page sends while the auth server is still answering.
let authAnswered: Promise<void>;
const sent: string[] = [];
const tokenFor = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.sig`;

const trip = () => ({
  id: TRIP,
  user_id: OWNER,
  title: "Lisbon Trip",
  start_date: "2026-10-01",
  end_date: world.endDate ?? "2026-10-03",
  itinerary: world.itinerary ?? [],
  trip_meta: world.tripMeta ?? {},
  share_token: world.shareToken,
  public_slug: world.publicSlug === undefined ? SLUG : world.publicSlug,
  visibility: world.visibility,
  is_hidden: world.isHidden ?? false,
});

// The column grant: anon and authenticated may select every trips column but
// share_token, so "*" and share_token are refused (42501) for everyone.
const refusedColumns = (cols: string) => cols === "*" || /\(\*\)|\bshare_token\b/.test(cols);
const PERMISSION_DENIED = { data: null, error: { code: "42501", message: "permission denied for table trips" } };

// RLS on trips since 20260901090000: members see the row; anyone sees a
// public trip; nobody else sees it at all.
const canSee = () =>
  world.user === OWNER ||
  (world.user !== null && world.user in world.collaborators) ||
  world.visibility === "public";

function fakeSupabase() {
  return {
    auth: {
      getSession: async () => ({ data: { session: world.user ? { access_token: tokenFor(world.user) } : null } }),
      getUser: async () => {
        await authAnswered;
        return { data: { user: world.user ? { id: world.user, email: "a@test.local" } : null } };
      },
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let head = false;
      let cols = "";
      const lookup = async () => {
        if (world.refusing === table) return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
        if (table === "users") return { data: { display_name: world.displayName ?? null, preferences: world.preferences ?? null }, error: null };
        if (table === "trips") {
          if (refusedColumns(cols)) return PERMISSION_DENIED;
          if (!canSee()) return { data: null, error: null };
          if ("user_id" in filters && filters.user_id !== OWNER) return { data: null, error: null };
          // Only the selected columns come back.
          const row = trip() as Record<string, unknown>;
          return { data: Object.fromEntries(cols.split(",").map((c) => [c.trim(), row[c.trim()]])), error: null };
        }
        // trip_collaborators: the caller's own membership row, with the trip.
        if (refusedColumns(cols)) return PERMISSION_DENIED;
        const role = world.collaborators[String(filters.user_id)];
        return { data: role ? { role, trips: trip() } : null, error: null };
      };
      const q = {
        select: (selected: string, opts?: { head?: boolean }) => {
          cols = selected;
          head = !!opts?.head;
          return q;
        },
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return q;
        },
        // Like the real builder, the query is sent only once something awaits it.
        maybeSingle: () => ({
          then: <T>(resolve: (v: Awaited<ReturnType<typeof lookup>>) => T, reject?: (e: unknown) => T) => {
            sent.push(table);
            return lookup().then(resolve, reject);
          },
        }),
        // .single() would answer PGRST116 for no row.
        single: async () => {
          const r = await q.maybeSingle();
          return r.data ? r : { data: null, error: { code: "PGRST116" } };
        },
        // The collaborator count query is awaited on the builder itself.
        then: (resolve: (v: unknown) => void) =>
          resolve(
            world.refusing === table
              ? { count: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
              : head
                ? { count: Object.keys(world.collaborators).length, error: null }
                : { data: [], error: null },
          ),
      };
      return q;
    },
  };
}
vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn(() => fakeSupabase()) }));

async function visit(locale = "en", search: Record<string, string | string[]> = {}) {
  const { default: TripDetailPage } = await import("./page");
  try {
    const el = (await TripDetailPage({ params: Promise.resolve({ id: TRIP, locale }), searchParams: Promise.resolve(search) })) as {
      props: {
        userRole: string;
        ownerDisplayName?: string;
        mapOpenAtFirst?: boolean;
        engagementSlot?: unknown;
        trip: { placesToEatDue?: boolean; itinerary?: Array<{ activities: object[] }> };
      };
    };
    lastItinerary = el.props.trip.itinerary;
    lastExploreBar = el.props.engagementSlot;
    lastByline = el.props.ownerDisplayName;
    lastPlacesToEatDue = el.props.trip.placesToEatDue;
    lastMapOpen = el.props.mapOpenAtFirst;
    return { editor: el.props.userRole };
  } catch (e) {
    if (e instanceof Redirect) return { redirect: e.url };
    if (e instanceof NotFound) return { notFound: true };
    throw e;
  }
}

beforeEach(() => {
  request.headers = {};
  flags.explore = false;
  world = { user: null, collaborators: {}, shareToken: TOKEN, visibility: "private" };
  authAnswered = Promise.resolve();
  sent.length = 0;
});

// The page makes a chip of the explore bar: it gets one only when the bar would draw something.
describe("the explore bar", () => {
  it("is sent to the owner when /explore is on, and to nobody when it is off", async () => {
    world.user = OWNER;
    await visit();
    expect(lastExploreBar).toBeUndefined();
    flags.explore = true;
    await visit();
    expect(lastExploreBar).toBeTruthy();
  });
});

// The plan comes first: a phone's first screen has no room for a map above it.
describe("the map's first state", () => {
  it("is closed for a phone, by its client hint or its user agent", async () => {
    world.user = OWNER;
    request.headers = { "sec-ch-ua-mobile": "?1" };
    await visit();
    expect(lastMapOpen).toBe(false);
    request.headers = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1" };
    await visit();
    expect(lastMapOpen).toBe(false);
  });

  it("is open for a computer, and for a request that says nothing of itself", async () => {
    world.user = OWNER;
    request.headers = { "sec-ch-ua-mobile": "?0", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/129.0.0.0 Safari/537.36" };
    await visit();
    expect(lastMapOpen).toBe(true);
    request.headers = {};
    await visit();
    expect(lastMapOpen).toBe(true);
  });
});

describe("the auth server's check runs alongside the trip read", () => {
  it("asks for the owner's trip before the auth server has answered", async () => {
    world.user = OWNER;
    let answer = () => {};
    authAnswered = new Promise<void>((resolve) => (answer = resolve));
    const page = visit();
    await vi.waitFor(() => expect(sent).toEqual(["trips"]), { timeout: 5000 });
    answer();
    expect(await page).toEqual({ editor: "owner" });
  });

  it("a cookie the auth server does not confirm gets no editor", async () => {
    world.user = OWNER;
    const fake = fakeSupabase();
    fake.auth.getUser = async () => ({ data: { user: null } });
    vi.mocked(createServerClient).mockReturnValueOnce(fake as never);
    expect(await visit()).toEqual({ redirect: `/auth/login?redirect=${encodeURIComponent(`/trips/${TRIP}`)}` });
  });
});

describe("a read the database refused", () => {
  // Each read decides between the editor, the public page and a 404, so a
  // refused one goes to the error page instead of reading as "not yours".
  it("for the owner's trip is the error page, not a 404", async () => {
    world.user = OWNER;
    world.refusing = "trips";
    await expect(visit()).rejects.toMatchObject({ code: "57014" });
  });

  it("for a member's membership is the error page, not a 404", async () => {
    world.user = "mate-1";
    world.collaborators = { "mate-1": "editor" };
    world.refusing = "trip_collaborators";
    await expect(visit()).rejects.toMatchObject({ code: "57014" });
  });

  it("for the collaborator count is the error page, not a solo trip without voting", async () => {
    world.user = OWNER;
    world.collaborators = { "mate-1": "editor" };
    world.refusing = "trip_collaborators";
    await expect(visit()).rejects.toMatchObject({ code: "57014" });
  });
});

// A trip saved before the list of closing days held its places said nothing of them on the day they are shut.
describe("the closures on the trip", () => {
  it("are said from the list as it is now, on a trip saved without them", async () => {
    world.user = OWNER;
    world.tripMeta = { destination: "Paris" };
    // Monday 14 and Tuesday 15 December 2026: the Louvre shuts on Tuesdays.
    world.itinerary = [
      { day_number: 1, date: "2026-12-14", activities: [{ id: "a1", name: "Louvre Museum", type: "museum" }] },
      { day_number: 2, date: "2026-12-15", activities: [] },
    ];
    await visit();
    expect(lastItinerary?.[0].activities[0]).toHaveProperty("closing", {
      dates: ["2026-12-15"],
      source: "https://www.louvre.fr/en/visit/hours-admission",
    });
  });
});

describe("members always get the editor, shared or not", () => {
  it("the owner of a shared trip gets the editor, not the read-only view", async () => {
    world.user = OWNER;
    expect(await visit()).toEqual({ editor: "owner" });
  });

  it("the owner of a published (public) trip gets the editor", async () => {
    world.user = OWNER;
    world.visibility = "public";
    expect(await visit("it")).toEqual({ editor: "owner" });
  });

  it("an invited editor of a shared trip gets the editor with their role", async () => {
    world.user = "mate-1";
    world.collaborators = { "mate-1": "editor" };
    expect(await visit()).toEqual({ editor: "editor" });
  });

  it("an invited voter gets the trip page with the voter role", async () => {
    world.user = "mate-2";
    world.collaborators = { "mate-2": "voter" };
    expect(await visit()).toEqual({ editor: "voter" });
  });
});

describe("the byline the owner would publish with", () => {
  // The viewer here signs in as a@test.local.
  it("is the profile's name", async () => {
    world.user = OWNER;
    world.displayName = "Ana Lopez";
    await visit();
    expect(lastByline).toBe("Ana Lopez");
  });

  it("is left out, and the failure logged, when the profile can't be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    world.user = OWNER;
    world.displayName = "Ana Lopez";
    world.refusing = "users";
    expect(await visit()).toEqual({ editor: "owner" });
    expect(lastByline).toBeUndefined();
    expect(logged).toHaveBeenCalledWith("[trip page: viewer name] read failed:", "canceling statement due to statement timeout");
    logged.mockRestore();
  });

  it("is never the email's local part (62 of 70 public trips showed it)", async () => {
    world.user = OWNER;
    world.displayName = "A";
    await visit();
    expect(lastByline).toBeUndefined();
    world.displayName = null;
    await visit();
    expect(lastByline).toBeUndefined();
  });
});

describe("the owner's first open of a kept trip", () => {
  // The page says when the trip's places to eat are due a check (lib/places/kept-trip.ts).
  beforeEach(() => {
    world.endDate = "2099-01-10";
  });

  it("is due for the owner, with or without a diet", async () => {
    world.user = OWNER;
    world.tripMeta = { dietary: ["vegan"] };
    await visit();
    expect(lastPlacesToEatDue).toBe(true);

    world.tripMeta = {};
    await visit();
    expect(lastPlacesToEatDue).toBe(true);
  });

  it("is not due for a member who is not the owner, once checked, or after the trip", async () => {
    world.tripMeta = { dietary: ["vegan"] };
    world.user = "mate-1";
    world.collaborators = { "mate-1": "editor" };
    await visit();
    expect(lastPlacesToEatDue).toBe(false);

    world.user = OWNER;
    world.tripMeta = { dietary: ["vegan"], places_to_eat_checked_at: "2026-11-04T10:00:00.000Z" };
    await visit();
    expect(lastPlacesToEatDue).toBe(false);

    world.tripMeta = { dietary: ["vegan"] };
    world.endDate = "2020-01-10";
    await visit();
    expect(lastPlacesToEatDue).toBe(false);
  });
});

describe("non-members", () => {
  it("a signed-in stranger on a public trip goes to its public page, keeping the locale", async () => {
    world.user = "stranger";
    world.visibility = "public";
    expect(await visit("es")).toEqual({ redirect: `/es/trip/${SLUG}` });
  });

  it("a signed-out visitor on a public trip goes to its public page", async () => {
    world.visibility = "public";
    expect(await visit()).toEqual({ redirect: `/trip/${SLUG}` });
  });

  it("is never sent to the share link, which would let them join the group", async () => {
    world.visibility = "public";
    for (const user of [null, "stranger"]) {
      world.user = user;
      const result = await visit("it");
      expect(JSON.stringify(result)).not.toContain(TOKEN);
      expect(JSON.stringify(result)).not.toContain("/shared/");
    }
  });

  it("a signed-out visitor on a private trip is sent to sign in and back to this trip", async () => {
    // The language on the login page, the destination unprefixed: the login
    // page's router adds the language, so a prefixed one became /it/it/...
    expect(await visit("it")).toEqual({
      redirect: `/it/auth/login?redirect=${encodeURIComponent(`/trips/${TRIP}`)}`,
    });
    expect(await visit("en")).toEqual({
      redirect: `/auth/login?redirect=${encodeURIComponent(`/trips/${TRIP}`)}`,
    });
  });

  it("a signed-out owner from the email about must-dos comes back to the card it opens", async () => {
    expect(await visit("en", { open: "who" })).toEqual({
      redirect: `/auth/login?redirect=${encodeURIComponent(`/trips/${TRIP}?open=who`)}`,
    });
    expect(await visit("pt", { open: "who" })).toEqual({
      redirect: `/pt/auth/login?redirect=${encodeURIComponent(`/trips/${TRIP}?open=who`)}`,
    });
    // Anything that isn't a chip's plain name stays behind.
    for (const open of ["//evil.com", "who&x=1", "WHO", "", ["who", "book"]]) {
      expect(await visit("en", { open })).toEqual({
        redirect: `/auth/login?redirect=${encodeURIComponent(`/trips/${TRIP}`)}`,
      });
    }
  });

  it("a signed-in stranger on a private trip gets a 404 (the token stays hidden)", async () => {
    world.user = "stranger";
    expect(await visit()).toEqual({ notFound: true });
  });

  it("a hidden public trip is not redirected to its public page", async () => {
    world.user = "stranger";
    world.visibility = "public";
    world.isHidden = true;
    expect(await visit()).toEqual({ notFound: true });
  });

  it("a public trip without a public page is a 404 for strangers", async () => {
    world.user = "stranger";
    world.visibility = "public";
    world.publicSlug = null;
    expect(await visit()).toEqual({ notFound: true });
  });
});

describe("a signed-in visitor who is not on a private trip", () => {
  const STRANGER = "stranger-1";
  const inviteRow = (over: Record<string, unknown> = {}) => ({
    token: "invite-token",
    is_active: true,
    expires_at: "2099-01-01T00:00:00Z",
    max_uses: 1,
    use_count: 0,
    ...over,
  });
  const open = async (locale = "en") => {
    const { default: TripPage } = await import("./page");
    return TripPage({ params: Promise.resolve({ id: TRIP, locale }) });
  };

  beforeEach(() => {
    world = { user: STRANGER, collaborators: {}, shareToken: null, visibility: "private" };
    authAnswered = Promise.resolve();
    invites.rows = [];
    invites.error = null;
    invites.asked = {};
  });

  it("goes to the invite emailed to their own address", async () => {
    invites.rows = [inviteRow()];
    await expect(open()).rejects.toMatchObject({ url: "/invite/invite-token" });
    expect(invites.asked).toMatchObject({ table: "trip_invites", trip_id: TRIP, recipient_email: "a@test.local" });
  });

  it("keeps the page's language on the way", async () => {
    invites.rows = [inviteRow()];
    await expect(open("it")).rejects.toMatchObject({ url: "/it/invite/invite-token" });
  });

  it("takes a usable one when an older invite is dead", async () => {
    invites.rows = [inviteRow({ token: "old", expires_at: "2020-01-01T00:00:00Z" }), inviteRow()];
    await expect(open()).rejects.toMatchObject({ url: "/invite/invite-token" });
  });

  it.each([
    ["none waiting", []],
    ["one that's expired", [inviteRow({ expires_at: "2020-01-01T00:00:00Z" })]],
    ["one that's used up", [inviteRow({ use_count: 1 })]],
    ["one that's been revoked", [inviteRow({ is_active: false })]],
  ])("sees that the trip isn't available with %s", async (_name, rows) => {
    invites.rows = rows;
    await expect(open()).rejects.toBeInstanceOf(NotFound);
  });

  it("sees that the trip isn't available when the invites can't be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    invites.error = { message: "read failed" };
    await expect(open()).rejects.toBeInstanceOf(NotFound);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
