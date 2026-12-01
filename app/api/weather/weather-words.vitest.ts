/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { weatherWordsOf } from "@/lib/weather/conditions";

/**
 * The few words the weather answer carries about the trip's days. They are the same English for every language (one
 * answer is kept for everyone who asks about a place and its days), and always words the page can say in its own.
 */

const upstream = vi.hoisted(() => ({ daily: null as unknown }));

vi.mock("@/lib/api-gateway", () => ({
  apiGateway: { fetch: async () => ({ response: new Response(null, { status: 200 }), data: { daily: upstream.daily } }) },
  CircuitOpenError: class CircuitOpenError extends Error {},
}));

// The cache: always a miss, and writes go nowhere.
vi.mock("@/lib/supabase/admin", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq", "gt", "gte", "lt", "single", "maybeSingle", "upsert", "insert", "update", "limit", "order"]) chain[m] = () => chain;
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null });
  return { createAdminClient: () => chain };
});

import { GET } from "./route";

// A trip a few weeks out, whenever this runs: the endpoint answers only for dates near the present.
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const asked = () => new NextRequest(`https://monkeytravel.app/api/weather?latitude=38.72&longitude=-9.14&startDate=${inDays(21)}&endDate=${inDays(25)}`);

/** Last year's days as the weather service gives them: millimetres of rain each day, at one average temperature. */
function days(rain: number[], temperature: number) {
  return {
    time: rain.map((_, i) => `2025-12-${String(i + 1).padStart(2, "0")}`),
    temperature_2m_max: rain.map(() => temperature + 4),
    temperature_2m_min: rain.map(() => temperature - 4),
    temperature_2m_mean: rain.map(() => temperature),
    precipitation_sum: rain,
    weathercode: rain.map(() => 3),
  };
}
async function wordsFor(rain: number[], temperature: number): Promise<string> {
  upstream.daily = days(rain, temperature);
  const res = await GET(asked());
  expect(res.status).toBe(200);
  return ((await res.json()) as { weather: { conditions: string } }).weather.conditions;
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the weather answer's words", () => {
  it("sum up the rain first, by the share of the trip's days that had it", async () => {
    expect(await wordsFor([5, 4, 0, 3], 12)).toBe("Frequent rain expected");
    expect(await wordsFor([5, 0, 0, 2, 0], 12)).toBe("Occasional rain possible");
    expect(await wordsFor([5, 0, 0, 0, 0], 12)).toBe("Mild temperatures");
  });

  it("count a day as rainy from more than a millimetre", async () => {
    expect(await wordsFor([1, 1, 1], 14)).toBe("Mild temperatures");
    expect(await wordsFor([1.1, 1.1, 1], 14)).toBe("Frequent rain expected");
  });

  it("then sum up how warm the days were", async () => {
    expect(await wordsFor([0, 0, 0], 33)).toBe("Hot and mostly dry");
    expect(await wordsFor([0, 0, 0], 24)).toBe("Warm and pleasant");
    expect(await wordsFor([0, 0, 0], 14)).toBe("Mild temperatures");
    expect(await wordsFor([0, 0, 0], 8)).toBe("Cool weather expected");
    expect(await wordsFor([0, 0, 0], 2)).toBe("Cold, possible snow");
  });

  it("are always words the page can say in its own language", async () => {
    for (const [rain, temperature] of [[[9, 9, 9], 10], [[9, 0, 0], 10], [[0], 40], [[0], 25], [[0], 15], [[0], 7], [[0], -3]] as Array<[number[], number]>) {
      expect(weatherWordsOf(await wordsFor(rain, temperature))).not.toBeNull();
    }
  });
});
