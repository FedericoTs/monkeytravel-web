import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WEATHER_WORDS, weatherWordsFor, weatherWordsOf, type WeatherWords } from "./conditions";

/**
 * The few words that sum up the weather on a trip's dates: which ones fit, what the endpoint calls them (in English,
 * the same answer for every language) and what each language's page calls them.
 */

const KEYS = Object.keys(WEATHER_WORDS) as WeatherWords[];
const over = (days: number, rainyDays: number, avgTemp: number) => weatherWordsFor({ days, rainyDays, avgTemp });

describe("which words fit", () => {
  it("rain on more than half the days is frequent rain, whatever the temperature", () => {
    expect(over(10, 6, 12)).toBe("frequentRain");
    expect(over(10, 6, 35)).toBe("frequentRain");
    expect(over(3, 2, 2)).toBe("frequentRain");
  });

  it("rain on more than three days in ten is occasional rain", () => {
    expect(over(10, 5, 12)).toBe("occasionalRain");
    expect(over(10, 4, 35)).toBe("occasionalRain");
  });

  it("with less rain than that, the temperature decides", () => {
    expect(over(10, 3, 30.1)).toBe("hotDry");
    expect(over(10, 3, 30)).toBe("warmPleasant");
    expect(over(10, 0, 20.1)).toBe("warmPleasant");
    expect(over(10, 0, 20)).toBe("mild");
    expect(over(10, 0, 10.1)).toBe("mild");
    expect(over(10, 0, 10)).toBe("cool");
    expect(over(10, 0, 5)).toBe("cool");
    expect(over(10, 0, 4.9)).toBe("coldSnow");
    expect(over(10, 0, -12)).toBe("coldSnow");
  });

  it("a trip of one dry day reads by its temperature", () => {
    expect(over(1, 0, 24)).toBe("warmPleasant");
  });
});

describe("the endpoint's words", () => {
  it("stay the English they always were", () => {
    expect(WEATHER_WORDS).toEqual({
      frequentRain: "Frequent rain expected",
      occasionalRain: "Occasional rain possible",
      hotDry: "Hot and mostly dry",
      coldSnow: "Cold, possible snow",
      warmPleasant: "Warm and pleasant",
      mild: "Mild temperatures",
      cool: "Cool weather expected",
    });
  });

  it("are each recognised by the page that shows them", () => {
    for (const key of KEYS) expect(weatherWordsOf(WEATHER_WORDS[key])).toBe(key);
  });

  it("other words are nobody's: an older answer, another source", () => {
    for (const other of ["", "Sunny spells", "frequent rain expected", "Frequent rain expected.", "frequentRain"]) {
      expect(weatherWordsOf(other), other).toBeNull();
    }
  });
});

describe("the page's words", () => {
  const words = (locale: string) =>
    (JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "trips.json"), "utf8")) as { seasonalContext: { weatherWords: Record<string, string> } })
      .seasonalContext.weatherWords;

  it("in English are the endpoint's own, so nothing changes for an English reader", () => {
    expect(words("en")).toEqual(WEATHER_WORDS);
  });

  it.each(["es", "it", "pt"])("in %s say each one in that language", (locale) => {
    const own = words(locale);
    expect(Object.keys(own).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(own[key].trim(), key).not.toBe("");
      expect(own[key], key).not.toBe(WEATHER_WORDS[key]);
    }
    // Seven different things to say are seven different sentences.
    expect(new Set(Object.values(own)).size).toBe(KEYS.length);
  });
});
