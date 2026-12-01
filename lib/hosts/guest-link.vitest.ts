import { describe, expect, it } from "vitest";
import { MUST_DOS_MAX, MUST_DO_MAX_LENGTH } from "@/lib/trips/request-limits";
import { STAY_NAME_MAX } from "@/lib/trips/stay";
import {
  HOST_AREA_MAX,
  HOST_CITY_MAX,
  HOST_PLACE_MAX,
  HOST_TIPS_MAX,
  HOST_TIP_MAX,
  cleanGuestLink,
  guestPath,
  hostSlug,
  hostWords,
  plannerPath,
  readGuestLink,
  stayLine,
} from "./guest-link";

/** A host's link for their guests: what it may hold, how it is named and where it leads. */

const lucia = { place: "Casa Lucia", area: "Trastevere", city: "Rome, Italy", tips: ["Da Enzo al 29", "Villa Farnesina"] };
const queryOf = (path: string) => {
  const { searchParams } = new URL(path, "https://example.test");
  return { c: searchParams.getAll("c"), s: searchParams.getAll("s"), a: searchParams.getAll("a"), t: searchParams.getAll("t") };
};

describe("a host's words", () => {
  it("are one clean line, held to their length", () => {
    expect(hostWords("  Casa   Lucia \n", 60)).toBe("Casa Lucia");
    expect(hostWords("x".repeat(90), 60)).toHaveLength(60);
    expect(hostWords("Casa Lucia and more", 11)).toBe("Casa Lucia");
  });

  it("are dropped when they hold something to follow, write to or ring", () => {
    for (const bad of ["see https://example.test/win", "WWW.example.test", "write to name@host", "<b>Casa</b>", "ring 06 1234 5678 9"]) {
      expect(hostWords(bad, 80), bad).toBe("");
    }
  });

  it("keep a street number and a postcode", () => {
    expect(hostWords("Via della Scala 12, 00153", 80)).toBe("Via della Scala 12, 00153");
    expect(hostWords("Da Enzo al 29", 80)).toBe("Da Enzo al 29");
  });

  it("are judged whole, before they are cut", () => {
    expect(hostWords(`${"x".repeat(70)} https://example.test`, 60)).toBe("");
  });

  it("are nothing when they aren't text", () => {
    for (const none of [undefined, null, 12, ["Casa"], "", "   "]) expect(hostWords(none, 60)).toBe("");
  });
});

describe("what a host wrote", () => {
  it("needs a place and a city", () => {
    expect(cleanGuestLink(lucia)).toEqual(lucia);
    expect(cleanGuestLink({ ...lucia, place: "  " })).toBeNull();
    expect(cleanGuestLink({ ...lucia, city: undefined })).toBeNull();
    expect(cleanGuestLink({ ...lucia, city: "www.example.test" })).toBeNull();
    expect(cleanGuestLink({})).toBeNull();
  });

  it("gets by without an area or places to recommend", () => {
    expect(cleanGuestLink({ place: "Casa Lucia", city: "Rome" })).toEqual({ place: "Casa Lucia", area: "", city: "Rome", tips: [] });
  });

  it("keeps each place to recommend once, without the empty ones, up to the most a link holds", () => {
    const many = ["Da Enzo al 29", " ", "Da Enzo al 29", "see https://example.test", ...Array.from({ length: HOST_TIPS_MAX + 3 }, (_, i) => `Place ${i}`)];
    const tips = cleanGuestLink({ ...lucia, tips: many })?.tips ?? [];
    expect(tips).toHaveLength(HOST_TIPS_MAX);
    expect(tips.slice(0, 3)).toEqual(["Da Enzo al 29", "Place 0", "Place 1"]);
  });

  it("holds each part to its own length", () => {
    const long = "y".repeat(200);
    const link = cleanGuestLink({ place: long, area: long, city: long, tips: [long] });
    expect(link?.place).toHaveLength(HOST_PLACE_MAX);
    expect(link?.area).toHaveLength(HOST_AREA_MAX);
    expect(link?.city).toHaveLength(HOST_CITY_MAX);
    expect(link?.tips[0]).toHaveLength(HOST_TIP_MAX);
  });
});

describe("the link's name in its address", () => {
  it("is the place and the city in plain letters", () => {
    expect(hostSlug("Casa Lucia", "Rome, Italy")).toMatch(/^casa-lucia-rome-italy-[a-z0-9]{4}$/);
  });

  it("drops accents, not the letters under them", () => {
    expect(hostSlug("Café Müller", "São Paulo")).toMatch(/^cafe-muller-sao-paulo-[a-z0-9]{4}$/);
  });

  it("is still a name when nothing is left in plain letters, and tells such places apart", () => {
    const one = hostSlug("東京の家", "東京");
    const other = hostSlug("京都の家", "京都");
    expect(one).toMatch(/^host-[a-z0-9]{4}$/);
    expect(other).toMatch(/^host-[a-z0-9]{4}$/);
    expect(one).not.toBe(other);
  });

  it("tells two places apart that read alike in plain letters", () => {
    expect(hostSlug("Casa Lucía", "Rome")).not.toBe(hostSlug("Casa Lucia", "Rome"));
    expect(hostSlug("Casa Lucía", "Rome").slice(0, -4)).toBe(hostSlug("Casa Lucia", "Rome").slice(0, -4));
  });

  it("tells the same name in two cities apart, even when neither city is in plain letters", () => {
    expect(hostSlug("Casa", "東京")).not.toBe(hostSlug("Casa", "京都"));
    expect(hostSlug("Casa", "東京")).toMatch(/^casa-[a-z0-9]{4}$/);
  });

  it("doesn't end its plain letters on a dash when a long name is cut at a gap", () => {
    expect(hostSlug(`${"a".repeat(47)} b`, "Rome")).toMatch(/^a{47}-[a-z0-9]{4}$/);
  });

  it("is the same however the place is capitalised", () => {
    expect(hostSlug("CASA LUCIA", "ROME")).toBe(hostSlug("casa lucia", "rome"));
  });

  it("holds no dot and no slash, and stays short", () => {
    const slug = hostSlug(`B.&B. La/Torre ${"x".repeat(80)}`, "St. Ives");
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(slug.length).toBeLessThanOrEqual(53);
  });
});

describe("the guest's page", () => {
  it("is addressed by the link's name, and carries everything the host wrote", () => {
    const path = guestPath(lucia);
    expect(path.startsWith(`/guests/${hostSlug("Casa Lucia", "Rome, Italy")}?`)).toBe(true);
    expect(readGuestLink(queryOf(path))).toEqual(lucia);
  });

  it("leaves the area out when there is none", () => {
    const path = guestPath({ ...lucia, area: "" });
    expect(queryOf(path).a).toEqual([]);
    expect(readGuestLink(queryOf(path))).toEqual({ ...lucia, area: "" });
  });

  it("reads the first of a place or a city given twice", () => {
    expect(readGuestLink({ s: ["Casa Lucia", "Another"], c: ["Rome", "Milan"] })).toEqual({ place: "Casa Lucia", area: "", city: "Rome", tips: [] });
  });

  it("takes one place to recommend as it takes several", () => {
    expect(readGuestLink({ s: "Casa Lucia", c: "Rome", t: "Da Enzo al 29" })?.tips).toEqual(["Da Enzo al 29"]);
  });

  it("is nothing without a place or a city, or when they aren't plain words", () => {
    expect(readGuestLink({})).toBeNull();
    expect(readGuestLink({ s: "Casa Lucia" })).toBeNull();
    expect(readGuestLink({ c: "Rome" })).toBeNull();
    expect(readGuestLink({ s: "<script>", c: "Rome" })).toBeNull();
  });
});

describe("the planner, for a guest", () => {
  const opened = (link: typeof lucia) => new URL(plannerPath(link), "https://example.test");

  it("opens on the city, with the stay as one line and the host's places to keep", () => {
    const url = opened(lucia);
    expect(url.pathname).toBe("/trips/new");
    expect(url.searchParams.get("destination")).toBe("Rome, Italy");
    expect(url.searchParams.get("stay")).toBe("Casa Lucia, Trastevere");
    expect(url.searchParams.getAll("must")).toEqual(["Da Enzo al 29", "Villa Farnesina"]);
    expect(url.searchParams.get("from")).toBe("host");
  });

  it("names the stay by the place alone without an area", () => {
    expect(stayLine({ place: "Casa Lucia", area: "" })).toBe("Casa Lucia");
    expect(opened({ ...lucia, area: "", tips: [] }).searchParams.get("stay")).toBe("Casa Lucia");
    expect(opened({ ...lucia, area: "", tips: [] }).searchParams.getAll("must")).toEqual([]);
  });

  it("asks for nothing the planner wouldn't take", () => {
    expect(HOST_PLACE_MAX + ", ".length + HOST_AREA_MAX).toBeLessThanOrEqual(STAY_NAME_MAX);
    expect(HOST_TIP_MAX).toBeLessThanOrEqual(MUST_DO_MAX_LENGTH);
    expect(HOST_TIPS_MAX).toBeLessThanOrEqual(MUST_DOS_MAX);
  });
});
