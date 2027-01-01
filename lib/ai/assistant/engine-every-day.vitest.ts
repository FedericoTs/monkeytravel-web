/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";

/**
 * A change they want on every day of a long trip comes in parts, and a part can come back with none of its days: "I've
 * updated all 13 days" with five changed. That part is asked once more, and the days still as they were are named.
 */

const generateContent = vi.fn();
vi.mock("@/lib/ai/genai-compat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/genai-compat")>()),
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent: (req: unknown) => generateContent(req) };
    }
  },
}));
vi.mock("@/lib/ai/cache-metrics", () => ({ logCacheMetrics: vi.fn() }));

const days = Array.from({ length: 9 }, (_, i) => ({
  day_number: i + 1,
  date: `2027-06-0${i + 1}`,
  activities: [{ name: `Beach ${String.fromCharCode(65 + i)}`, time_slot: "morning", start_time: "09:00" }],
})) as unknown as ItineraryDay[];
const input = { message: "change every day", destination: "Mallorca, Spain", tripTitle: "Mallorca", days, locale: "en", autoApply: true };
const answer = (changed: number[], more: number[] = [], reply = "I've updated all 9 days of your trip.") => ({
  response: { text: () => JSON.stringify({ reply, more_days: more, edits: changed.map((n) => ({ day_number: n, summary: `Fun day ${n}`, activities: [{ name: `Aquarium ${n}`, start_time: "09:00" }] })) }) },
});
const asked = (call: number) => JSON.stringify(generateContent.mock.calls[call][0]);

let mod: typeof import("./engine");
beforeEach(async () => {
  vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
  generateContent.mockReset();
  mod = await import("./engine");
});
const run = async (over: Partial<Parameters<typeof mod.assistTrip>[0]> = {}) => {
  const out = await mod.assistTrip({ ...input, ...over });
  return { reply: out.reply, changed: out.edits.map((e) => e.day_number) };
};

describe("a change on every day of a long trip", () => {
  it("asks once more for a part that changed none of its days", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6])).mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([7, 8, 9]));
    const out = await run();
    expect(asked(1)).not.toContain("your last answer changed none");
    expect(asked(2)).toContain("Now return Days 7, 8, 9");
    expect(asked(2)).toContain("your last answer changed none of Days 7, 8, 9");
    expect(out).toEqual({ reply: "I've updated all 9 days of your trip.", changed: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
  });

  it("speaks of all the days when the reply was written for its first part", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6], [7, 8, 9], "Fun for the kids across the first 6 days!")).mockResolvedValueOnce(answer([7, 8, 9]));
    expect((await run()).reply).toBe("Fun for the kids across all 9 days!");
  });

  it("speaks of all the days after a first part of five", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5], [6, 7, 8, 9], "Fun across the first five days!")).mockResolvedValueOnce(answer([6, 7, 8, 9]));
    expect((await run()).reply).toBe("Fun across all 9 days!");
  });

  it("speaks of all the days when the first part held more than it said", async () => {
    generateContent.mockResolvedValue(answer([1, 2, 3, 4, 5, 6, 7, 8, 9], [], "Lighter plans for the first 6 days."));
    expect((await run()).reply).toBe("Lighter plans for all 9 days.");
  });

  it("leaves the reply to a longer trip, whose first days can be just those", async () => {
    generateContent.mockImplementation(async () => ({
      response: { text: () => JSON.stringify({ reply: "The first 2 days keep the beach.", trip_length: 11, more_days: [], edits: [9, 10, 11].map((n) => ({ day_number: n, summary: "New", activities: [{ name: `Cove ${n}`, start_time: "09:00" }] })) }) },
    }));
    expect((await run({ message: "add 2 more days" })).reply).toContain("The first 2 days keep the beach.");
  });

  it("keeps the first part's days in the reply when the rest never came", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6], [7, 8, 9], "Fun for the kids across the first 6 days!")).mockRejectedValue(new Error("timeout"));
    const out = await run();
    expect(out.changed).toEqual([1, 2, 3, 4, 5, 6]);
    expect(out.reply).toContain("across the first 6 days!");
  });

  it("asks once more when the part gave its days back as they were", async () => {
    const same = { response: { text: () => JSON.stringify({ reply: "ok", edits: [7, 8, 9].map((n) => ({ day_number: n, activities: days[n - 1].activities })) }) } };
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6])).mockResolvedValueOnce(same).mockResolvedValueOnce(answer([7, 8, 9]));
    expect((await run()).changed).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("names the days still as they were, after one more try and no other", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6])).mockResolvedValue(answer([]));
    const out = await run();
    expect(generateContent).toHaveBeenCalledTimes(3);
    expect(out.changed).toEqual([1, 2, 3, 4, 5, 6]);
    expect(out.reply).toBe("I've updated all 9 days of your trip. (This change covers Day 1, 2, 3, 4, 5, 6 only. Ask me for Day 7, 8, 9 if you want that changed too.)");
  });

  it("keeps the first answer when the second try fails", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6])).mockResolvedValueOnce(answer([])).mockRejectedValue(new Error("Invalid argument"));
    expect((await run()).reply).toContain("Ask me for Day 7, 8, 9");
  });

  it("doesn't ask again for a part that changed some of its days, and names the others", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6])).mockResolvedValueOnce(answer([7, 9]));
    const out = await run();
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(out.reply).toContain("Ask me for Day 8 if");
  });

  it("doesn't offer the days they set apart", async () => {
    generateContent.mockResolvedValueOnce(answer([2, 3, 4], [], "Something fun every day of the trip now.")).mockResolvedValue(answer([]));
    expect((await run({ message: "something fun every day but not the first", days: days.slice(0, 4) })).reply).toBe("Something fun every day of the trip now.");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("doesn't ask again when they asked for something on some days", async () => {
    generateContent.mockResolvedValueOnce(answer([1, 2, 3, 4, 5, 6], [7, 8, 9], "More fun days.")).mockResolvedValueOnce(answer([]));
    const out = await run({ message: "make it more fun for the kids" });
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(out.reply).toBe("More fun days.");
  });
});

describe("a reply that says every day changed", () => {
  const says = (reply: string, changed = [1, 2, 3], message = "more local food") => {
    generateContent.mockResolvedValueOnce(answer(changed, [], reply));
    return run({ message, days: days.slice(0, 4) });
  };

  it("names the ones that didn't", async () => {
    expect((await says("I've added local food to every day of your itinerary.")).reply).toContain("(This change covers Day 1, 2, 3 only. Ask me for Day 4");
    expect((await says("Local food across all days!", [1, 2, 3, 4])).reply).toBe("Local food across all days!");
  });

  it("says nothing more of one day's change, nor of days that had nothing to take out or to regroup", async () => {
    expect((await says("I've added the market, open to all on every day of the week.", [2])).reply).not.toContain("covers Day");
    expect((await says("I've removed the bars from all days.", [1, 2], "remove the bars")).reply).not.toContain("covers Day");
    expect((await says("All days are grouped by area.", [1, 2], "group nearby places")).reply).not.toContain("covers Day");
  });
});

describe("what they say they don't want", () => {
  const message = "nooo I don't want to go to the beach that much, do other things";

  it("is changed, not only agreed with", async () => {
    generateContent.mockResolvedValueOnce(answer([], [], "Got it! We will keep a good mix of other fun things.")).mockResolvedValueOnce(answer([2, 3], [], "Fewer beaches now."));
    const out = await run({ message, days: days.slice(0, 4) });
    expect(asked(1)).toContain("They told you what they don't want");
    expect(out).toEqual({ reply: "Fewer beaches now.", changed: [2, 3] });
  });

  it("is left to the talk when either of them asks something, and in a question about money", async () => {
    generateContent.mockResolvedValue(answer([], [], "What would you like instead?"));
    await run({ message, days: days.slice(0, 4) });
    expect(generateContent).toHaveBeenCalledTimes(1);
    generateContent.mockClear().mockResolvedValue(answer([], [], "There are three of them."));
    await run({ message: "I don't want too many beaches, how many are there?", days: days.slice(0, 4) });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});

describe("a day left with one place where it had three", () => {
  const pin = { lat: 39.57, lng: 2.65 };
  const at = (type: string) => (name: string, start_time: string) => ({ name, type, start_time, duration_minutes: 90, coordinates: pin });
  const see = at("attraction");
  const eat = at("restaurant");
  const meals = (n: number) => [eat(`Bar ${n}`, "13:00"), eat(`Bodega ${n}`, "20:00")];
  const week = [1, 2, 3].map((n) => ({
    day_number: n,
    date: `2027-06-0${n}`,
    activities: [see(`Beach ${n}`, "09:00"), see(`Cove ${n}`, "11:00"), see(`Church ${n}`, "15:30"), ...meals(n)],
  })) as unknown as ItineraryDay[];
  const change = { response: { text: () => JSON.stringify({ reply: "Day 2 has the aquarium.", edits: [{ day_number: 2, summary: "Aquarium", activities: [see("Palma Aquarium", "10:00"), ...meals(2)] }] }) } };
  const place = (name: string) => ({ name, description: "Slides and pools", location: "Palma", coordinates: pin, type: "activity", minutes: 90 });
  const gap = { response: { text: () => JSON.stringify({ gaps: [{ n: 1, places: [place("Beach 1"), place("Western Water Park")] }] }), usageMetadata: {} } };
  const askFor = (message: string) => mod.assistTrip({ ...input, days: week, message });
  const names = (out: Awaited<ReturnType<typeof askFor>>) => out.edits[0].activities.map((a) => `${a.start_time} ${a.name}`);

  it("gets one more that suits what they asked, and none the trip already has", async () => {
    generateContent.mockResolvedValueOnce(change).mockResolvedValue(gap);
    const out = await askFor("something fun for the kids on day 2 instead");
    expect(names(out)).toEqual(["10:00 Palma Aquarium", "13:00 Bar 2", "15:00 Western Water Park", "20:00 Bodega 2"]);
    expect(out.gapsOpened).toEqual({ found: 1, filled: 1 });
    expect(asked(1)).toContain("something fun for the kids on day 2 instead");
    expect(asked(1)).toContain("Church 2");
  });

  it("stays as the change left it when no place comes", async () => {
    generateContent.mockResolvedValueOnce(change).mockRejectedValue(new Error("busy"));
    const out = await askFor("something fun for the kids on day 2 instead");
    expect(names(out)).toEqual(["10:00 Palma Aquarium", "13:00 Bar 2", "20:00 Bodega 2"]);
    expect(out.gapsOpened).toEqual({ found: 1, filled: 0 });
  });

  it("isn't asked about when they want a lighter day", async () => {
    generateContent.mockResolvedValue(change);
    const out = await askFor("make day 2 lighter, only the aquarium");
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(out.gapsOpened).toBeUndefined();
  });
});

describe("a sight put on two days of a change", () => {
  const pin = { lat: 39.57, lng: 2.65 };
  const see = (name: string, start_time: string) => ({ name, type: "attraction", start_time, duration_minutes: 90, coordinates: pin });
  const week = [1, 2, 3].map((n) => ({ day_number: n, date: `2027-06-0${n}`, activities: [see(`Beach ${n}`, "09:00")] })) as unknown as ItineraryDay[];
  const change = (reply: string) => ({
    response: { text: () => JSON.stringify({ reply, edits: [1, 2, 3].map((n) => ({ day_number: n, summary: "Fun", activities: [see(n === 2 ? "Western Water Park" : "Palma Aquarium", "10:00")] })) }) },
  });
  const other = { response: { text: () => JSON.stringify({ replacements: [{ n: 1, places: [{ name: "Katmandu Park", description: "Rides", location: "Magaluf", coordinates: pin }] }] }), usageMetadata: {} } };
  const askFor = async (reply: string) => {
    generateContent.mockReset().mockResolvedValueOnce(change(reply)).mockResolvedValue(other);
    return mod.assistTrip({ ...input, days: week, message: "something fun for the kids every day" });
  };

  it("gets another on the later one, that suits what they asked", async () => {
    const out = await askFor("Three fun days, with the Palma Aquarium.");
    expect(out.edits.map((e) => e.activities[0].name)).toEqual(["Palma Aquarium", "Western Water Park", "Katmandu Park"]);
    expect(out.sightRepeats).toEqual({ found: 1, replaced: 1 });
    expect(out.reply).toBe("Three fun days, with the Palma Aquarium.");
    expect(asked(1)).toContain("something fun for the kids every day");
    expect(asked(1)).toContain("Beach 2");
  });

  it("is said to be on the day that had it, when the reply named it for the other", async () => {
    const days = week.map((d) => (d.day_number === 3 ? { ...d, activities: [see("Palma Aquarium", "09:00")] } : d)) as unknown as ItineraryDay[];
    const oneDay = (reply: string) => ({
      response: { text: () => JSON.stringify({ reply, edits: [{ day_number: 1, summary: "Fun", activities: [see("Beach 1", "09:00"), see("Palma Aquarium Family Visit", "11:00")] }] }) },
    });
    const ask = async (reply: string) => {
      generateContent.mockReset().mockResolvedValueOnce(oneDay(reply)).mockResolvedValue(other);
      return mod.assistTrip({ ...input, days, message: "something fun for the kids on day 1 too" });
    };
    const out = await ask("Day 1 now has the Palma Aquarium Family Visit.");
    expect(out.edits[0].activities.map((a) => a.name)).toEqual(["Beach 1", "Katmandu Park"]);
    expect(out.reply).toBe("Day 1 now has the Palma Aquarium Family Visit. (Already on Day 3, so not added again: Palma Aquarium Family Visit.)");
    expect((await ask("A fun first day.")).reply).toBe("A fun first day.");
  });

  it("has its name in the reply", async () => {
    expect((await askFor("Day 1: Palma Aquarium. Day 2: slides. Day 3: Palma Aquarium.")).reply).toBe("Day 1: Palma Aquarium. Day 2: slides. Day 3: Katmandu Park.");
  });
});

describe("a day that now has lunch where it had dinner", () => {
  const pin = (lat: number, lng: number) => ({ lat, lng });
  const eat = (name: string, start_time: string) => ({ name, type: "restaurant", start_time, duration_minutes: 90, coordinates: pin(39.571, 2.65) });
  const see = (name: string, start_time: string) => ({ name, type: "attraction", start_time, duration_minutes: 90, coordinates: pin(39.567, 2.648) });
  const week = [1, 2, 3].map((n) => ({ day_number: n, date: `2027-06-0${n}`, activities: [see(`Beach ${n}`, "10:00"), eat(`Bodega ${n}`, "20:00")] })) as unknown as ItineraryDay[];
  const change = (activities: unknown[]) => ({ response: { text: () => JSON.stringify({ reply: "Day 2 has the aquarium.", edits: [{ day_number: 2, summary: "Aquarium", activities }] }) } });
  const dinner = { response: { text: () => JSON.stringify({ dinners: [{ n: 1, name: "Celler Sa Premsa", description: "Mallorcan plates", location: "Palma", coordinates: pin(39.572, 2.654) }] }), usageMetadata: {} } };
  const askFor = (message: string) => mod.assistTrip({ ...input, days: week, message });

  it("has another place asked for its dinner, on their budget", async () => {
    generateContent.mockResolvedValueOnce(change([see("Palma Aquarium", "10:00"), eat("Bodega 2", "13:00")])).mockResolvedValue(dinner);
    const out = await askFor("an aquarium instead of the beach on day 2");
    expect(out.edits[0].activities.map((a) => a.name)).toEqual(["Palma Aquarium", "Bodega 2", "Celler Sa Premsa"]);
    expect(asked(1)).toContain("Bodega 2");
    expect(asked(1)).toContain("Each one mid-priced");
  });

  it("has none asked for when it kept its dinner, or lost it and gets its own back", async () => {
    generateContent.mockResolvedValue(change([see("Palma Aquarium", "10:00")]));
    const out = await askFor("an aquarium instead of the beach on day 2");
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(out.edits[0].activities.map((a) => `${a.start_time} ${a.name}`)).toEqual(["10:00 Palma Aquarium", "20:00 Bodega 2"]);
  });
});
