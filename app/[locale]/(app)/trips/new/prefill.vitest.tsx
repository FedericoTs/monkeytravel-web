// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isValidElement } from "react";
import { MUST_DOS_MAX, MUST_DO_MAX_LENGTH } from "@/lib/trips/request-limits";
import { STAY_NAME_MAX } from "@/lib/trips/stay";

/** The places a link asks the planner to keep, and the stay it names, are cleaned here, before the wizard sees them. */

vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("@/lib/destinations/data", () => ({ getDestinationBySlug: () => undefined }));
vi.mock("./NewTripWizard", () => ({ default: () => null }));

const { default: NewTripPage } = await import("./page");

const mustDosFor = async (must?: string | string[]) => {
  const page = await NewTripPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ must }) });
  if (!isValidElement(page)) throw new Error("no element");
  return (page.props as { prefilledTripShape: { mustDos: string[] } }).prefilledTripShape.mustDos;
};

describe("places to keep, from a link", () => {
  it("none without any", async () => {
    expect(await mustDosFor()).toEqual([]);
  });

  it("takes one or several", async () => {
    expect(await mustDosFor("Colosseum")).toEqual(["Colosseum"]);
    expect(await mustDosFor(["Colosseum", "Da Enzo"])).toEqual(["Colosseum", "Da Enzo"]);
  });

  it("trims them and drops empty ones", async () => {
    expect(await mustDosFor(["  Colosseum ", "   "])).toEqual(["Colosseum"]);
  });

  it("holds them to what the server takes", async () => {
    const many = Array.from({ length: MUST_DOS_MAX + 2 }, (_, i) => `Place ${i}`);
    expect(await mustDosFor(many)).toHaveLength(MUST_DOS_MAX);
    expect((await mustDosFor("x".repeat(MUST_DO_MAX_LENGTH + 5)))[0]).toHaveLength(MUST_DO_MAX_LENGTH);
  });
});

const monthFor = async (month?: string | string[]) => {
  const page = await NewTripPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ month }) });
  if (!isValidElement(page)) throw new Error("no element");
  return (page.props as { prefilledTripShape: { month: number | null } }).prefilledTripShape.month;
};

describe("the month a link plans for", () => {
  it("takes 1 to 12", async () => {
    expect(await monthFor("1")).toBe(1);
    expect(await monthFor("3")).toBe(3);
    expect(await monthFor("12")).toBe(12);
    expect(await monthFor(["10", "2"])).toBe(10);
  });

  it("drops anything else", async () => {
    expect(await monthFor()).toBeNull();
    for (const bad of ["0", "13", "march", "3.5", "-3", "03x", "", " 3"]) {
      expect(await monthFor(bad), bad).toBeNull();
    }
  });
});

describe("the picks' season", () => {
  const seasonFor = async (month?: string) => {
    const page = await NewTripPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ month }) });
    if (!isValidElement(page)) throw new Error("no element");
    return (page.props as { seasonMonth: number }).seasonMonth;
  };

  it("is the month a link plans for", async () => {
    // Next month, so it can't be this month by chance.
    const next = (new Date().getMonth() + 1) % 12 + 1;
    expect(await seasonFor(String(next))).toBe(next);
  });

  it("is this month otherwise", async () => {
    expect(await seasonFor()).toBe(new Date().getMonth() + 1);
    expect(await seasonFor("13")).toBe(new Date().getMonth() + 1);
  });
});

const stayFor = async (stay?: string | string[]) => {
  const page = await NewTripPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ stay }) });
  if (!isValidElement(page)) throw new Error("no element");
  return (page.props as { prefilledTripShape: { stay: string | null } }).prefilledTripShape.stay;
};

describe("where they're staying, from a link", () => {
  it("none without one", async () => {
    expect(await stayFor()).toBeNull();
    expect(await stayFor("")).toBeNull();
    expect(await stayFor("   ")).toBeNull();
  });

  it("takes it as one clean line", async () => {
    expect(await stayFor("Casa Lucia, Trastevere")).toBe("Casa Lucia, Trastevere");
    expect(await stayFor("  Casa   Lucia,\n Trastevere ")).toBe("Casa Lucia, Trastevere");
    expect(await stayFor(["Casa Lucia", "Another place"])).toBe("Casa Lucia");
  });

  it("holds it to the length a typed stay may have", async () => {
    expect(await stayFor("x".repeat(STAY_NAME_MAX + 30))).toHaveLength(STAY_NAME_MAX);
  });
});

const stayAtFor = async (sp: Record<string, string>) => {
  const page = await NewTripPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve(sp) });
  if (!isValidElement(page)) throw new Error("no element");
  return (page.props as { prefilledTripShape: { stayAt: unknown } }).prefilledTripShape.stayAt;
};

describe("where the stay is, from a host's link", () => {
  it("comes with the stay, to about a metre", async () => {
    expect(await stayAtFor({ stay: "Casa Lucia", stayLat: "41.889134", stayLng: "12.470212" })).toEqual({ lat: 41.88913, lng: 12.47021 });
  });

  it("is nothing without a stay, or when it isn't a point on the map", async () => {
    expect(await stayAtFor({ stayLat: "41.9", stayLng: "12.5" })).toBeNull();
    expect(await stayAtFor({ stay: "Casa Lucia", stayLat: "95", stayLng: "12.5" })).toBeNull();
    expect(await stayAtFor({ stay: "Casa Lucia", stayLat: "41.9" })).toBeNull();
    expect(await stayAtFor({ stay: "Casa Lucia" })).toBeNull();
  });
});
