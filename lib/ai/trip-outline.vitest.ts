import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TripCreationParams } from "@/types";

/** The outline a long trip is written from, and how the trip is split into parts. */

let answer = "";
const prompts: string[] = [];
// What the outline's model was set up with: its answer's shape (responseSchema) among it.
const configs: Array<{
  generationConfig?: { responseSchema?: { properties: { days: { items: { required: string[]; properties: { places: { description: string } } } } } } };
}> = [];
vi.mock("@/lib/ai/genai-compat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/genai-compat")>();
  return {
    ...actual,
    GoogleGenerativeAI: class {
      getGenerativeModel(config: (typeof configs)[number]) {
        configs.push(config);
        return {
          generateContent: async (prompt: string) => {
            prompts.push(prompt);
            return { response: { text: () => answer, usageMetadata: undefined } };
          },
        };
      }
    },
  };
});

const { generateTripOutline, readableName, splitIntoParts } = await import("./trip-outline");

const params = {
  destination: "Rome, Italy",
  startDate: "2027-05-01",
  endDate: "2027-05-03",
  budgetTier: "balanced",
  pace: "moderate",
  vibes: ["cultural"],
  interests: [],
} as TripCreationParams;

const day = (n: number, places: string[]) => ({ day_number: n, theme: `Theme ${n}`, area: `Area ${n}`, places });

beforeEach(() => {
  prompts.length = 0;
});

describe("splitIntoParts", () => {
  it.each([
    [3, ["1-3"]],
    [6, ["1-3", "4-6"]],
    [7, ["1-4", "5-7"]],
    [10, ["1-4", "5-7", "8-10"]],
    [14, ["1-4", "5-8", "9-11", "12-14"]],
  ])("splits %i days into %j", (total, expected) => {
    expect(splitIntoParts(total).map((p) => `${p.from}-${p.to}`)).toEqual(expected);
  });
});

// Seen in Seoul trips' outlines: "Hwang生 Gukbap" as a day's dinner, three runs of four, and "汝矣島漢江公園 Yeouido
// Hangang Park" among a day's places: shown as written to a traveller reading English.
describe("readableName", () => {
  it("drops letters of another script from a name in Latin letters, with what they leave behind", () => {
    expect(readableName("Hwang生 Gukbap")).toBe("Hwang Gukbap");
    expect(readableName("汝矣島漢江公園 Yeouido Hangang Park")).toBe("Yeouido Hangang Park");
    expect(readableName("Ichiran (一蘭) Shibuya")).toBe("Ichiran Shibuya");
    expect(readableName("Wat Pho（วัดโพธิ์）")).toBe("Wat Pho");
    expect(readableName("Yeouido Park · 여의도공원")).toBe("Yeouido Park");
    expect(readableName("すし Dai")).toBe("Dai");
    expect(readableName("Ramen ラーメン Ichiran")).toBe("Ramen Ichiran");
  });

  it("keeps a name in Latin letters alone, accents and joined letters too, and one in another script alone", () => {
    expect(readableName("  Basilique du Sacré-Cœur  ")).toBe("Basilique du Sacré-Cœur");
    expect(readableName("Café de Flore (Saint-Germain)")).toBe("Café de Flore (Saint-Germain)");
    expect(readableName("경복궁")).toBe("경복궁");
    expect(readableName("東京 2020")).toBe("東京 2020");
  });
});

describe("generateTripOutline", () => {
  it("names each day's places and meals in the trip's letters", async () => {
    answer = JSON.stringify({
      days: [
        { ...day(1, ["汝矣島漢江公園 Yeouido Hangang Park", "Ichiran (一蘭) Shibuya"]), lunch: "Wat Pho（วัดโพธิ์）Café", dinner: "Hwang生 Gukbap" },
        { ...day(2, ["Yeouido Hangang Park"]), lunch: "Lunch 2", dinner: "Dinner 2" },
        { ...day(3, ["c"]), lunch: "Lunch 3", dinner: "Dinner 3" },
      ],
    });
    const outline = await generateTripOutline(params, 3);
    expect(outline?.days[0]).toMatchObject({ places: ["Yeouido Hangang Park", "Ichiran Shibuya"], lunch: "Wat Pho Café", dinner: "Hwang Gukbap" });
    // Read once cleaned, the park on day 2 is the one day 1 holds.
    expect(outline?.days[1].places).toEqual([]);
  });

  it("asks for every day's lunch and dinner, never the same restaurant on two days, and can't be answered without them", async () => {
    answer = JSON.stringify({ days: [1, 2, 3].map((n) => ({ ...day(n, [`Place ${n}`]), lunch: `Lunch ${n}`, dinner: `Dinner ${n}` })) });
    await generateTripOutline(params, 3);
    expect(prompts[0]).toContain(
      "Give each day its lunch, near its places at midday, and its dinner, near where it ends at the local dinner hour: real restaurants open then, suited to the budget (on a budget or balanced trip never a Michelin-starred, tasting-menu or fine-dining place unless the request asks for one or gives a special evening), and never the same restaurant on two days."
    );
    expect(configs.at(-1)?.generationConfig?.responseSchema?.properties.days.items.required).toEqual(
      expect.arrayContaining(["lunch", "dinner"])
    );
  });

  // Seen live: a falafel shop listed among a day's places was eaten at 11:00, then the day's lunch at 12:30.
  it("builds a day around sights and experiences, its meals named on their own, a must-do place to eat aside", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline(params, 3);
    expect(configs.at(-1)?.generationConfig?.responseSchema?.properties.days.items.properties.places.description).toContain(
      "Not a restaurant or café to eat at unless it is a must-do: the day's lunch and dinner are named on their own."
    );
  });

  it("keeps each day's lunch and dinner, a restaurant named again on a later day staying on the first", async () => {
    answer = JSON.stringify({
      days: [
        { ...day(1, ["Pantheon"]), lunch: "Roscioli", dinner: "Armando al Pantheon" },
        { ...day(2, ["Colosseum"]), lunch: " Roscioli ", dinner: " Da Enzo al 29 " },
        { ...day(3, ["Villa Borghese"]), lunch: 42, dinner: "ARMANDO AL PANTHEON" },
      ],
    });
    const outline = await generateTripOutline(params, 3);
    expect(outline?.days.map((d) => [d.lunch, d.dinner])).toEqual([
      ["Roscioli", "Armando al Pantheon"],
      ["", "Da Enzo al 29"],
      ["", ""],
    ]);
  });

  it("keeps a place the model put on two days on the first one only", async () => {
    answer = JSON.stringify({ days: [day(1, ["Colosseum", "Roman Forum"]), day(2, ["colosseum!", "Pantheon"]), day(3, ["Trastevere"])] });
    const outline = await generateTripOutline(params, 3);
    expect(outline?.days.map((d) => d.places)).toEqual([["Colosseum", "Roman Forum"], ["Pantheon"], ["Trastevere"]]);
  });

  it("gives up when the days don't match the trip, so the trip is written in one piece", async () => {
    answer = JSON.stringify({ days: [day(1, ["Colosseum"]), day(3, ["Pantheon"])] });
    expect(await generateTripOutline(params, 3)).toBeNull();
    answer = "not json";
    expect(await generateTripOutline(params, 3)).toBeNull();
  });

  it("asks for themes in the page's language", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline(params, 3, "it");
    expect(prompts[0]).toContain("Write each theme and area in Italian.");
    await generateTripOutline(params, 3, "en");
    expect(prompts[1]).not.toContain("Write each theme and area");
  });

  it("builds the days from the places travellers kept, when there are some", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline(params, 3, "en", [
      { name: "Colosseum", type: "landmark" },
      { name: "Roscioli", type: "restaurant" },
    ]);
    expect(prompts[0]).toContain("Places travellers kept here");
    expect(prompts[0]).toContain("Colosseum; Roscioli.");
    await generateTripOutline(params, 3, "en");
    expect(prompts[1]).not.toContain("Places travellers kept here");
  });

  // Seen live: a Paris outline listed the Centre Pompidou (shut for works to 2030), the plan route took it out of the
  // finished day, and the day began at lunch.
  it("names a place shut for the whole trip and never offers it as a kept place", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    const paris = { ...params, destination: "Paris, France", startDate: "2026-12-07", endDate: "2026-12-09" };
    await generateTripOutline(paris, 3, "en", [
      { name: "Centre Pompidou", type: "museum" },
      { name: "Musée d'Orsay", type: "museum" },
    ]);
    expect(prompts[0]).toContain("Closed for the whole trip, never plan a visit: Centre Pompidou (closed for renovation until 2030).");
    expect(prompts[0]).toContain("named exactly as listed: Musée d'Orsay.");
    await generateTripOutline(params, 3, "en");
    expect(prompts[1]).not.toContain("Closed for the whole trip");
  });

  it("outlines the days for who's coming", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline({ ...params, tripIntent: "solo" }, 3);
    expect(prompts[0]).toContain("Travellers: one person travelling alone.");
    await generateTripOutline({ ...params, tripIntent: "group" }, 3);
    expect(prompts[1]).toContain("Travellers: friends travelling together.");
    await generateTripOutline(params, 3);
    expect(prompts[2]).not.toContain("Travellers:");
    await generateTripOutline({ ...params, tripIntent: "family", childrenAges: ["under3"] }, 3);
    expect(prompts[3]).toContain("Children's ages: under 3:");
  });

  it("outlines a special trip's evening on its day", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline({ ...params, tripIntent: "couple", occasion: { kind: "anniversary", date: "2027-05-02" } }, 3);
    expect(prompts[0]).toContain("Occasion: an anniversary on day 2 (2027-05-02).");
    await generateTripOutline(params, 3);
    expect(prompts[1]).not.toContain("Occasion:");
  });

  it("outlines the first and last day for when they arrive and leave", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline(
      { ...params, arrival: { when: "evening", date: "2027-05-01" }, departure: { when: "morning", date: "2027-05-03" } },
      3
    );
    expect(prompts[0]).toContain("Travel days: They arrive on day 1 in the evening:");
    expect(prompts[0]).toContain("They leave on the last day in the morning:");
    await generateTripOutline(params, 3);
    expect(prompts[1]).not.toContain("Travel days:");
  });

  it("outlines the days around where they're staying, when they said", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline({ ...params, stay: { name: "Memmo Alfama", coordinates: { lat: 38.7111, lng: -9.1306 } } }, 3);
    expect(prompts[0]).toContain("Staying at: Memmo Alfama (38.7111, -9.1306).");
    await generateTripOutline(params, 3);
    expect(prompts[1]).not.toContain("Staying at");
  });

  it("keeps every place to eat to the trip's diet", async () => {
    answer = JSON.stringify({ days: [day(1, ["a"]), day(2, ["b"]), day(3, ["c"])] });
    await generateTripOutline({ ...params, profilePreferences: { dietaryPreferences: ["vegan", "gluten-free"] } }, 3);
    expect(prompts[0]).toContain("Diet: vegan, gluten-free. Every place to eat must suit it.");
    await generateTripOutline(params, 3);
    expect(prompts[1]).not.toContain("Diet:");
  });
});
