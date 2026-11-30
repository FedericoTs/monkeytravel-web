/**
 * The few words that sum up the weather on a trip's dates. The weather
 * endpoint answers the same for every language, since its answers are kept
 * for everyone who asks about the same place and days: so it says which of
 * these it is in English, and the page that shows it says it in its own.
 */
export const WEATHER_WORDS = {
  frequentRain: "Frequent rain expected",
  occasionalRain: "Occasional rain possible",
  hotDry: "Hot and mostly dry",
  coldSnow: "Cold, possible snow",
  warmPleasant: "Warm and pleasant",
  mild: "Mild temperatures",
  cool: "Cool weather expected",
} as const;

export type WeatherWords = keyof typeof WEATHER_WORDS;

/** Which words fit: rain first, by the share of days that had it, then how warm the days were on average. */
export function weatherWordsFor({ rainyDays, days, avgTemp }: { rainyDays: number; days: number; avgTemp: number }): WeatherWords {
  if (rainyDays > days * 0.5) return "frequentRain";
  if (rainyDays > days * 0.3) return "occasionalRain";
  if (avgTemp > 30) return "hotDry";
  if (avgTemp < 5) return "coldSnow";
  if (avgTemp > 20) return "warmPleasant";
  if (avgTemp > 10) return "mild";
  return "cool";
}

/** The endpoint's words as one of ours, or null for words that aren't: an older answer, another source. */
export function weatherWordsOf(said: string): WeatherWords | null {
  return (Object.keys(WEATHER_WORDS) as WeatherWords[]).find((key) => WEATHER_WORDS[key] === said) ?? null;
}
