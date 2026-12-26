/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";
import { daylightFor } from "@/lib/ai/daylight";

/**
 * Asked for "the Colosseum at sunset" on a December day, a reply put the visit at 17:30: an hour after the Colosseum
 * shuts, and after dark. A visit the change puts outside its place's listed hours goes inside them, as the plan's own
 * do, and the reply says what moved, and why, unless the traveller gave a time.
 */

const generateContent = vi.fn();
vi.mock("@/lib/ai/genai-compat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/genai-compat")>();
  return {
    ...actual,
    GoogleGenerativeAI: class {
      getGenerativeModel() {
        return { generateContent: (req: unknown) => generateContent(req) };
      }
    },
  };
});
vi.mock("@/lib/ai/cache-metrics", () => ({ logCacheMetrics: vi.fn() }));

const { assistTrip } = await import("./engine");

const VATICAN = { lat: 41.9065, lng: 12.4536 };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const PANTHEON = { lat: 41.8986, lng: 12.4769 };
const TREVI = { lat: 41.9009, lng: 12.4833 };

const stop = (id: string, name: string, start_time: string, duration_minutes: number, coordinates: { lat: number; lng: number }) => ({
  id,
  name,
  start_time,
  duration_minutes,
  coordinates,
  type: "landmark",
  time_slot: "morning",
});
const days = [
  { day_number: 1, date: "2026-12-15", activities: [stop("a1", "Vatican Museums", "09:30", 180, VATICAN)] },
  {
    day_number: 2,
    date: "2026-12-16",
    activities: [stop("a2", "Pantheon", "10:00", 60, PANTHEON), stop("a3", "Trevi Fountain", "12:00", 45, TREVI)],
  },
] as unknown as ItineraryDay[];

/** The model's answer: the Colosseum added on Day 2, "for the sunset", at 17:30 for an hour and a half unless told another time. */
const answer = (
  reply: string,
  description = "Watch the sunset over the Colosseum.",
  more: Record<string, unknown> = {},
  colosseum: { start_time: string; duration_minutes: number } = { start_time: "17:30", duration_minutes: 90 },
) => ({
  response: {
    text: () =>
      JSON.stringify({
        reply,
        edits: [
          {
            day_number: 2,
            summary: "The Colosseum at sunset",
            activities: [
              { name: "Pantheon", start_time: "10:00", duration_minutes: 60, type: "landmark", coordinates: PANTHEON },
              { name: "Trevi Fountain", start_time: "12:00", duration_minutes: 45, type: "landmark", coordinates: TREVI },
              { name: "Colosseum", ...colosseum, type: "landmark", description, coordinates: COLOSSEUM },
            ],
          },
        ],
        ...more,
      }),
    usageMetadata: {},
  },
});
const input = {
  message: "On day 2 add the Colosseum for the sunset",
  destination: "Rome, Italy",
  tripTitle: "Rome",
  days,
  startDate: "2026-12-15",
  locale: "en",
};
const dayTwo = (out: Awaited<ReturnType<typeof assistTrip>>) =>
  out.edits.find((e) => e.day_number === 2)!.activities.map((a) => `${a.start_time} ${a.name}`);
const sunset = daylightFor(COLOSSEUM, "2026-12-16", "2026-12-16")!.first.sunset;

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});

describe("assistTrip on a visit outside its place's hours", () => {
  it("puts the visit inside the hours, says what moved and that the place shuts before the sun sets, and counts it", async () => {
    generateContent.mockResolvedValue(answer("Added the Colosseum for sunset on Day 2."));
    const out = await assistTrip(input);
    expect(dayTwo(out)).toEqual(["10:00 Pantheon", "12:00 Colosseum", "17:30 Trevi Fountain"]);
    expect(out.reply).toContain(
      `(Day 2: Colosseum closes at 16:30, before the sun sets about ${sunset}, so I swapped its time with Trevi Fountain: it now starts at 12:00.)`,
    );
    expect(out.visitHours).toEqual({ checked: 2, outside: 1, moved: 1, shortened: 0, left: [] });
  });

  it("takes the sunset out of what the moved visit says, and keeps the rest of it", async () => {
    generateContent.mockResolvedValue(
      answer("Added the Colosseum for sunset on Day 2.", "The amphitheatre of ancient Rome. Watch the sunset over the Colosseum."),
    );
    const out = await assistTrip(input);
    const colosseum = out.edits.find((e) => e.day_number === 2)!.activities.find((a) => a.name === "Colosseum")!;
    expect(`${colosseum.start_time} ${colosseum.description}`).toBe("12:00 The amphitheatre of ancient Rome.");
    expect(out.reply).toContain(`before the sun sets about ${sunset}`);
  });

  it("puts a visit the reply timed to the sunset inside the hours when the place shuts first", async () => {
    // The sun sets inside the visit, so the sunset step keeps it; the Colosseum's last entry is long past by then.
    generateContent.mockResolvedValue(
      answer(`Added the Colosseum for the sunset at ${sunset} on Day 2.`, undefined, {}, { start_time: "16:00", duration_minutes: 60 }),
    );
    const out = await assistTrip(input);
    expect(dayTwo(out)).toEqual(["10:00 Pantheon", "12:00 Colosseum", "16:00 Trevi Fountain"]);
    expect(out.reply).toContain(
      `(Day 2: Colosseum closes at 16:30, before the sun sets about ${sunset}, so I swapped its time with Trevi Fountain: it now starts at 12:00.)`,
    );
    expect(out.sunStops).toEqual({ found: 1, onTime: 1, moved: 0, left: { closesFirst: 0, noRoom: 0 } });
    expect(out.visitHours).toEqual({ checked: 2, outside: 1, moved: 1, shortened: 0, left: [] });
  });

  it("leaves a stop the sunset step moved where it put it, and swaps another visit with a sight that isn't one", async () => {
    const PINCIO = { lat: 41.9112, lng: 12.4797 };
    const BORGHESE = { lat: 41.9142, lng: 12.4923 };
    generateContent.mockResolvedValue({
      response: {
        text: () =>
          JSON.stringify({
            reply: "Added the Pincio for the sunset and the Galleria Borghese on Day 2.",
            edits: [
              {
                day_number: 2,
                activities: [
                  { name: "Trevi Fountain", start_time: "12:00", duration_minutes: 45, type: "landmark", coordinates: TREVI },
                  { name: "Galleria Borghese", start_time: "18:00", duration_minutes: 120, type: "museum", coordinates: BORGHESE },
                  {
                    name: "Terrazza del Pincio",
                    start_time: "20:30",
                    duration_minutes: 60,
                    type: "attraction",
                    description: "Watch the sunset over the domes of Rome.",
                    coordinates: PINCIO,
                  },
                ],
              },
            ],
          }),
        usageMetadata: {},
      },
    });
    const out = await assistTrip({ ...input, message: "On day 2 add the Galleria Borghese and the sunset from the Pincio" });
    const pincio = dayTwo(out).find((s) => s.endsWith("Terrazza del Pincio"))!;
    // The terrace went to the sunset first; its slot would have fitted the gallery, and was the nearer.
    expect(dayTwo(out)).toEqual(["12:00 Galleria Borghese", pincio, "18:00 Trevi Fountain"]);
    expect(out.reply).toContain(`so I moved Terrazza del Pincio to ${pincio.slice(0, 5)}.)`);
    expect(out.reply).toContain(
      "(Day 2: Galleria Borghese is open 09:00 to 19:00, last entry 17:45, so I swapped its time with Trevi Fountain: it now starts at 12:00.)",
    );
  });

  it("puts a stop for the sunset at the sunset before it looks at hours, so the stop isn't swapped first and moved again", async () => {
    // Castel Sant'Angelo is open to 19:30, last entry 18:30: its terrace sees the sunset, though not at 20:00.
    const CASTLE = { lat: 41.9031, lng: 12.4663 };
    generateContent.mockResolvedValue({
      response: {
        text: () =>
          JSON.stringify({
            reply: "Added Castel Sant'Angelo for the sunset on Day 2.",
            edits: [
              {
                day_number: 2,
                activities: [
                  { name: "Pantheon", start_time: "10:00", duration_minutes: 60, type: "landmark", coordinates: PANTHEON },
                  { name: "Trevi Fountain", start_time: "12:00", duration_minutes: 45, type: "landmark", coordinates: TREVI },
                  {
                    name: "Castel Sant'Angelo",
                    start_time: "20:00",
                    duration_minutes: 60,
                    type: "landmark",
                    description: "Watch the sunset from the terrace over the Tiber.",
                    coordinates: CASTLE,
                  },
                ],
              },
            ],
          }),
        usageMetadata: {},
      },
    });
    const out = await assistTrip({ ...input, message: "On day 2 add Castel Sant'Angelo for the sunset" });
    const set = daylightFor(CASTLE, "2026-12-16", "2026-12-16")!.first.sunset!;
    const minutes = Number(set.slice(0, 2)) * 60 + Number(set.slice(3, 5));
    const start = Math.round((minutes - 45) / 5) * 5;
    const at = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
    expect(dayTwo(out)).toEqual(["10:00 Pantheon", "12:00 Trevi Fountain", `${at} Castel Sant'Angelo`]);
    expect(out.reply).toContain(`so I moved Castel Sant'Angelo to ${at}.)`);
    expect(out.reply).not.toContain("swapped its time");
  });

  it("says so in the reply's language, on a page in another", async () => {
    generateContent.mockResolvedValue(answer("He añadido el Coliseo para el atardecer del día 2.", "Contempla la puesta de sol sobre el Coliseo."));
    const out = await assistTrip({ ...input, message: "añade el coliseo al atardecer el día 2" });
    expect(out.reply).toContain(
      `(Día 2: Colosseum cierra a las 16:30, antes de que se ponga el sol, hacia las ${sunset}, así que he cambiado su hora por la de Trevi Fountain: ahora empieza a las 12:00.)`,
    );
  });

  it("names a visit its day can't fit, and leaves it where the reply put it", async () => {
    generateContent.mockResolvedValue({
      response: {
        text: () =>
          JSON.stringify({
            reply: "Added the Colosseum on Day 2.",
            edits: [
              {
                day_number: 2,
                activities: [
                  { name: "Colosseum", start_time: "17:30", duration_minutes: 90, type: "landmark", coordinates: COLOSSEUM },
                  { name: "Da Enzo al 29", start_time: "19:30", duration_minutes: 90, type: "restaurant", coordinates: TREVI },
                ],
              },
            ],
          }),
        usageMetadata: {},
      },
    });
    const out = await assistTrip({ ...input, message: "add the colosseum to day 2" });
    expect(dayTwo(out)).toEqual(["17:30 Colosseum", "19:30 Da Enzo al 29"]);
    expect(out.reply).toContain("(Check Day 2: Colosseum is open 08:30 to 16:30, last entry 15:30, and the plan has it at 17:30.)");
    expect(out.visitHours).toMatchObject({ outside: 1, moved: 0, left: ["Colosseum (2026-12-16 17:30)"] });
  });

  it("counts nothing when the changed days have no place of listed hours", async () => {
    generateContent.mockResolvedValue({
      response: {
        text: () =>
          JSON.stringify({
            reply: "Moved the Trevi Fountain to the afternoon on Day 2.",
            edits: [{ day_number: 2, activities: [{ name: "Trevi Fountain", start_time: "15:00", duration_minutes: 45, type: "landmark", coordinates: TREVI }] }],
          }),
        usageMetadata: {},
      },
    });
    const out = await assistTrip({ ...input, message: "move the trevi fountain to the afternoon on day 2" });
    expect(dayTwo(out)).toEqual(["15:00 Trevi Fountain"]);
    expect(out).not.toHaveProperty("visitHours");
  });

  it("keeps the time the traveller gave", async () => {
    generateContent.mockResolvedValue(answer("Added the Colosseum at 17:30 on Day 2."));
    const out = await assistTrip({ ...input, message: "put the colosseum at 17:30 on day 2" });
    expect(dayTwo(out)).toContain("17:30 Colosseum");
    expect(out.reply).not.toContain("16:30");
    expect(out).not.toHaveProperty("visitHours");
  });

  it("leaves a day they travel on to the times they gave", async () => {
    generateContent.mockResolvedValue(answer("Added the Colosseum for sunset on Day 2.", undefined, { travel_times: [{ day: 2, arrives: "08:00", by: "train" }] }));
    const out = await assistTrip({
      ...input,
      history: [
        { role: "user" as const, text: "We get to Rome by train at 08:00 on day 2" },
        { role: "assistant" as const, text: "Noted: your day 2 starts after you arrive." },
      ],
    });
    expect(dayTwo(out)).toContain("17:30 Colosseum");
    expect(out).not.toHaveProperty("visitHours");
  });
});
