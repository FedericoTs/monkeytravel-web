// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeQuery } from "@/tests/fake-supabase";
import { curatedFor } from "./curated";

/**
 * A stop shows its place's Wikimedia photo, else a generic table for a meal, else none: never Google's, and
 * nothing here is paid. A plan being generated never waits for a new lookup; a saved trip does.
 */

const KNOWN = new Map([["colosseum|rome italy", "/api/images/wikimedia/aaaaaaaaaaaaaaaaaaaa-500.jpg?a=X&l=CC+BY-SA+4.0&f=Colosseo.jpg"]]);
const PHOTO = KNOWN.get("colosseum|rome italy")!;
const landmarkPhotos = vi.fn<(lookups: { key: string }[], opts: { waitMs: number; maxNew: number }) => Promise<Map<string, string>>>(async (lookups) => {
  return new Map(lookups.flatMap((l) => (KNOWN.has(l.key) ? [[l.key, KNOWN.get(l.key)!] as const] : [])));
});
vi.mock("@/lib/images/landmark-photos", () => ({ landmarkPhotos: (...a: Parameters<typeof landmarkPhotos>) => landmarkPhotos(...a) }));

// The Colosseum is a place Google found before, under another name; so are a
// dinner Google took for the Colosseum and a show whose name says its city.
const GOOGLE_FOUND: Record<string, string> = {
  "colosseum|rome italy": "Colosseo",
  "dinner at felice a testaccio|rome italy": "Colosseum",
  "flamenco show at tablao cordobes|rome italy": "Tablao Flamenco Cordobes | Barcelona",
};
let down = false;
const keysOf = (q: FakeQuery) => (q.filters.find(([op]) => op === "in")?.[2] ?? []) as string[];
const db = fakeSupabase((q: FakeQuery) => {
  if (q.table !== "places_v2_lookup" || q.op !== "select") return { data: null, error: null };
  if (down) return { data: null, error: { message: "down" } };
  const rows = keysOf(q)
    .filter((k) => k in GOOGLE_FOUND)
    .map((k) => ({ normalized_key: k, places_v2: { display_name: GOOGLE_FOUND[k], latitude: 41.8902, longitude: 12.4922 } }));
  return { data: rows, error: null };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
const network = vi.fn();
vi.stubGlobal("fetch", network);

const { fetchActivityImages } = await import("./activity");

type Activity = { name: string; type: string; image_url?: string; coordinates?: { lat: number; lng: number } };
const rome = async (activities: Activity[], opts?: { wait?: boolean }) => {
  await fetchActivityImages([{ activities }], "Rome, Italy", opts);
  return activities.map((a) => a.image_url);
};

beforeEach(() => {
  landmarkPhotos.mockClear();
  network.mockClear();
  db.log.length = 0;
  down = false;
});

describe("fetchActivityImages", () => {
  it("shows the place's Wikimedia photo, a generic table for a meal, none for the rest, and asks Google nothing", async () => {
    expect(
      await rome([
        { name: "Colosseum", type: "attraction" },
        { name: "Pantheon", type: "landmark", coordinates: { lat: 41.8986, lng: 12.4769 } },
        { name: "Gelato stop", type: "food" },
      ]),
    ).toEqual([PHOTO, undefined, curatedFor("Gelato stop", "food")]);
    expect(network).not.toHaveBeenCalled();
    expect(db.log.map((q) => [q.table, q.op])).toEqual([["places_v2_lookup", "select"]]);
  });

  it("replaces whatever else a stop names, and keeps the Wikimedia photo it has", async () => {
    const google = "/api/places/photo?name=places%2FChIJcol%2Fphotos%2Fp&w=600&h=400&t=attraction";
    const older = "/api/images/wikimedia/bbbbbbbbbbbbbbbbbbbb-500.jpg?a=X&l=CC+BY-SA+3.0&f=X.jpg";
    const own = "/api/images/wikimedia/cccccccccccccccccccc-500.jpg?a=X&l=CC0&f=X.jpg";
    expect(
      await rome([
        { name: "Colosseum", type: "attraction", image_url: google },
        { name: "Pantheon", type: "landmark", image_url: older },
        { name: "Trevi Fountain", type: "landmark", image_url: "https://images.pexels.com/photos/1/old.jpeg" },
        { name: "Villa Borghese", type: "park", image_url: own },
      ]),
    ).toEqual([PHOTO, undefined, undefined, own]);
    expect(landmarkPhotos.mock.calls[0][0].map((l) => l.key)).toEqual(["colosseum|rome italy", "pantheon|rome italy", "trevi fountain|rome italy"]);
  });

  it("takes the photo off a stop with no name to look up", async () => {
    expect(await rome([{ name: "", type: "landmark", image_url: "https://images.pexels.com/photos/1/old.jpeg" }])).toEqual([undefined]);
  });

  it("looks nothing up when every stop has its photo", async () => {
    await rome([{ name: "Colosseum", type: "attraction", image_url: PHOTO }], { wait: true });
    expect(landmarkPhotos).not.toHaveBeenCalled();
    expect(db.log).toEqual([]);
  });

  it("looks a name that comes twice up once, for both", async () => {
    expect(await rome([{ name: "Colosseum", type: "attraction" }, { name: "colosseum!", type: "landmark" }])).toEqual([PHOTO, PHOTO]);
    expect(landmarkPhotos.mock.calls[0][0]).toHaveLength(1);
  });

  it("asks with Google's name and coordinates for a known place, the activity's own otherwise, without a point for a missing one, and not for transport", async () => {
    await rome([
      { name: "Colosseum", type: "attraction" },
      { name: "Pantheon", type: "landmark", coordinates: { lat: 41.8986, lng: 12.4769 } },
      { name: "Train to Florence", type: "transport", coordinates: { lat: 41.9, lng: 12.5 } },
      { name: "Gelato stop", type: "food", coordinates: { lat: 0, lng: 0 } },
    ]);
    expect(landmarkPhotos.mock.calls[0][0]).toEqual([
      { key: "colosseum|rome italy", names: ["Colosseo", "Colosseum"], lat: 41.8902, lng: 12.4922, meal: false, destination: "Rome, Italy" },
      { key: "pantheon|rome italy", names: ["Pantheon"], lat: 41.8986, lng: 12.4769, meal: false, destination: "Rome, Italy" },
      { key: "gelato stop|rome italy", names: ["Gelato stop"], meal: true },
    ]);
  });

  it("asks for the sights before the places to eat, each in the plan's order", async () => {
    await rome([
      { name: "Breakfast at Bar del Fico", type: "cafe" },
      { name: "Pantheon", type: "landmark" },
      { name: "Lunch at Armando", type: "restaurant" },
      { name: "Trevi Fountain", type: "landmark" },
    ]);
    expect(landmarkPhotos.mock.calls[0][0].map((l) => l.key.split("|")[0])).toEqual(["pantheon", "trevi fountain", "breakfast at bar del fico", "lunch at armando"]);
  });

  it("does not lend Google's name or point when its place is another one", async () => {
    await rome([{ name: "Dinner at Felice a Testaccio", type: "restaurant", coordinates: { lat: 41.8765, lng: 12.4762 } }]);
    expect(landmarkPhotos.mock.calls[0][0]).toEqual([
      { key: "dinner at felice a testaccio|rome italy", names: ["Dinner at Felice a Testaccio"], lat: 41.8765, lng: 12.4762, meal: true, destination: "Rome, Italy" },
    ]);
  });

  it("lends the first part of Google's name only: the rest says where the place is", async () => {
    await rome([{ name: "Flamenco Show at Tablao Cordobes", type: "entertainment" }]);
    expect(landmarkPhotos.mock.calls[0][0]).toEqual([
      { key: "flamenco show at tablao cordobes|rome italy", names: ["Tablao Flamenco Cordobes", "Flamenco Show at Tablao Cordobes"], lat: 41.8902, lng: 12.4922, meal: false, destination: "Rome, Italy" },
    ]);
  });

  it("waits for new lookups for a saved trip, never for a plan being generated", async () => {
    await rome([{ name: "Pantheon", type: "landmark" }]);
    await rome([{ name: "Pantheon", type: "landmark" }], { wait: true });
    expect(landmarkPhotos.mock.calls.map(([, opts]) => opts)).toEqual([
      { waitMs: 0, maxNew: 40 },
      { waitMs: 5000, maxNew: 12 },
    ]);
  });

  it("reads the known places of a long trip in a few requests, each short enough for an address", async () => {
    const names = Array.from({ length: 150 }, (_, i) => `Museum of a rather long name number ${i}`);
    await rome(names.map((name) => ({ name, type: "museum" })));
    const reads = db.log.map(keysOf);
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.length).toBeLessThan(5);
    expect(reads.flat()).toHaveLength(names.length);
    for (const keys of reads) expect(keys.map(encodeURIComponent).join("%2C").length).toBeLessThanOrEqual(6000);
  });

  it("still finds photos when the known places can't be read, and gives stand-ins when the photos can't", async () => {
    down = true;
    expect(await rome([{ name: "Colosseum", type: "attraction" }])).toEqual([PHOTO]);
    landmarkPhotos.mockRejectedValueOnce(new Error("cache down"));
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    expect(await rome([{ name: "Colosseum", type: "attraction" }, { name: "Gelato stop", type: "food" }])).toEqual([undefined, curatedFor("Gelato stop", "food")]);
  });
});
