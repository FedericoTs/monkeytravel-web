import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { firstPageForFlags, keepKeysOutOfFlags } from "./flags-first-page";

/** The first visit's page, as the feature-flag request sends it: with any key replaced. */

describe("the first page, for flags", () => {
  it("has the key replaced in its address, its path and its referrer", () => {
    expect(
      firstPageForFlags({ r: "https://monkeytravel.app/shared/abc-123", u: "https://monkeytravel.app/es/day/7f3c/2027-03-26?k=SECRET&slot=d2" }),
    ).toEqual({
      $initial_current_url: "https://monkeytravel.app/es/day/7f3c/2027-03-26?slot=d2",
      $initial_pathname: "/es/day/7f3c/2027-03-26",
      $initial_referrer: "https://monkeytravel.app/shared/:token",
    });
  });

  it("is nothing when no key is in it, or nothing was stored", () => {
    expect(firstPageForFlags({ r: "$direct", u: "https://monkeytravel.app/es/trips/new?destination=Rome" })).toBeNull();
    expect(firstPageForFlags(undefined)).toBeNull();
    expect(firstPageForFlags("https://monkeytravel.app/shared/abc-123")).toBeNull();
  });

  it("sends the address alone when it isn't a whole one, as the SDK finds no path in it", () => {
    expect(firstPageForFlags({ u: "/shared/abc-123" })).toEqual({ $initial_current_url: "/shared/:token" });
  });
});

describe("keeping keys out of the feature-flag request", () => {
  it("sets the first page for flags, without asking for the flags again, only when a key is in it", () => {
    const set: unknown[] = [];
    const sdk = (stored: unknown) => ({
      get_property: (name: string) => (name === "$initial_person_info" ? stored : undefined),
      setPersonPropertiesForFlags: (properties: Record<string, string>, reload?: boolean) => void set.push([properties, reload]),
    });
    keepKeysOutOfFlags(sdk({ u: "https://monkeytravel.app/shared/abc-123" }));
    keepKeysOutOfFlags(sdk({ u: "https://monkeytravel.app/" }));
    keepKeysOutOfFlags(sdk(undefined));
    expect(set).toEqual([[{ $initial_current_url: "https://monkeytravel.app/shared/:token", $initial_pathname: "/shared/:token" }, false]]);
  });

  it("is what the app runs before and after each consent choice it applies", () => {
    const source = readFileSync("instrumentation-client.ts", "utf8");
    expect(source).toMatch(/keepKeysOutOfFlags\(ph\);\s*applyPosthogConsent\(ph, initialConsent\);\s*keepKeysOutOfFlags\(ph\);/);
    expect(source).toMatch(/keepKeysOutOfFlags\(posthog\);\s*applyPosthogConsent\(posthog, event\.detail \?\? getStoredConsent\(\)\);\s*keepKeysOutOfFlags\(posthog\);/);
  });
});
