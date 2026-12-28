/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import official from "./official.json";
import { getDatasetSize, getKnownIso2Codes, lookupVisaRequirement } from "./lookup";

const codes = getKnownIso2Codes();
const rule = (from: string, to: string) => {
  const found = lookupVisaRequirement(from, to);
  return found && `${found.status}${found.days ? ` ${found.days}` : ""}`;
};
const needing = (status: string, to: string) => codes.filter((from) => lookupVisaRequirement(from, to)?.status === status);
const EU = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" ");

describe("the visa data", () => {
  it("has a rule for nearly every passport and country", () => {
    expect(codes).toHaveLength(199);
    expect(getDatasetSize()).toBeGreaterThan(39_000);
    expect(getDatasetSize()).toBeLessThanOrEqual(199 * 198);
  });

  it("has no visa and no limit between countries of the European Union", () => {
    for (const from of EU) for (const to of EU) if (from !== to) expect(rule(from, to), `${from} to ${to}`).toBe("visa free");
  });

  it("knows who needs a permit before the trip", () => {
    expect(needing("eta", "US")).toHaveLength(42);
    for (const [from, to] of [["IT", "US"], ["IT", "GB"], ["US", "GB"], ["IT", "CA"], ["GB", "NZ"], ["GB", "AU"], ["US", "AU"], ["IT", "IL"], ["US", "KE"], ["IT", "LK"], ["FR", "SC"], ["HK", "GB"], ["GB", "MZ"], ["US", "KZ"]])
      expect(lookupVisaRequirement(from, to)?.status, `${from} to ${to}`).toBe("eta");
    expect(rule("US", "CA")).toMatch(/^visa free/);
    expect(rule("IE", "GB")).toBe("visa free");
    expect(rule("IN", "GB")).toBe("visa required");
  });

  it("has the rules that changed lately", () => {
    expect(rule("US", "TH")).toBe("visa free 30");
    expect(rule("MX", "TH")).toBe("e-visa 60");
    expect(rule("GB", "CN")).toBe("visa free 30");
    expect(rule("IT", "KR")).toBe("visa free 90");
    expect(rule("MX", "KR")).toMatch(/^eta/);
    expect(rule("GB", "MW")).toBe("e-visa");
    expect(rule("GB", "MU")).toBe("visa free 60");
    expect(rule("FR", "MU")).toBe("visa free 90");
  });

  it("keeps every rule a government publishes", () => {
    for (const { to, rules, sources } of official) {
      expect(sources[0]).toMatch(/^https:/);
      for (const { from, status, days } of rules as { from: string | string[]; status: string; days?: number }[]) {
        if (typeof from === "string") continue;
        for (const passport of from) {
          if (passport === to) continue;
          expect(rule(passport, to), `${passport} to ${to}`).toMatch(days ? new RegExp(`^${status} ${days}$`) : new RegExp(`^${status}`));
        }
      }
    }
  });

  it("gives no stay where a visa decides it, and none over a year", () => {
    for (const from of codes)
      for (const to of codes) {
        const found = lookupVisaRequirement(from, to);
        if (!found?.days) continue;
        expect(["visa required", "no admission"], `${from} to ${to}`).not.toContain(found.status);
        expect(found.days).toBeLessThanOrEqual(365);
      }
  });
});
