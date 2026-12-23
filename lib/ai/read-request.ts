/**
 * A trip typed into the destination box as a request ("18 days in Vietnam in
 * August, family of four") rather than a place: one short question reads it
 * into the wizard's fields. The answer is checked by readingOf before
 * anything is filled in, and the words themselves go to the planner as notes.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { nextMovingFeasts } from "@/lib/ai/moving-feasts";
import { TRIP_VIBES } from "@/types";
import type { ReadingAnswer } from "@/lib/wizard/request-reading";

const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    places: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING },
          days: { type: SchemaType.INTEGER },
        },
        required: ["name", "days"],
      },
    },
    back: { type: SchemaType.BOOLEAN },
    days: { type: SchemaType.INTEGER },
    start_date: { type: SchemaType.STRING },
    end_date: { type: SchemaType.STRING },
    month: { type: SchemaType.INTEGER },
    who: { type: SchemaType.STRING },
    vibes: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING, enum: [...TRIP_VIBES] } },
    budget: { type: SchemaType.STRING },
  },
  required: ["places", "back", "days", "start_date", "end_date", "month", "who", "vibes", "budget"],
};

const TIMEOUT_MS = 8000;

/** The question, with the day of the week so "next Friday" can be counted. */
export function readingQuestion(text: string, today: string, language: SupportedLanguage): string {
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  return [
    "Someone typed this into a trip planner's destination box, where a place's name goes:",
    '"""',
    text,
    '"""',
    `Today is ${today}, a ${weekday}.`,
    "",
    "Read the trip it asks for, and take nothing that isn't in it:",
    `- places: the places they want to stay in or visit, in the order of the trip, each as Google Maps names it in ${LANGUAGE_NAMES[language]}. A country or region they name is one place, unless they also name the places to visit in it. Leave out where they set off from or fly home from, unless they stay there; but where a round trip sets off from and comes back to is its first place. With each place, the days they give it, else 0. No places when they name none.`,
    '- back: true when the trip comes back at the end to its first place ("and back", a return, a round trip), else false. That place isn\'t listed again for it.',
    "- days: how many days the whole trip lasts, when they say or their dates show it, else 0.",
    "- start_date and end_date: YYYY-MM-DD, only when they give a day of the month or name a holiday (Christmas, New Year's Eve, Easter, in any language): the next such dates from today, a holiday among the trip's days, the end date being the trip's last day (8 days from the 12th end on the 19th). A month alone is no dates: it is month. Else \"\".",
    `- A trip for a holiday of one day, never starting before today: three days or more start the day before it, and with no length said it runs from the day before it to two days after. These holidays move: ${nextMovingFeasts(today)}.`,
    "- month: the month they travel in, 1 to 12, when they name one but no dates, else 0.",
    '- who: "solo", "couple", "family" or "friends", when they say who is going, else "".',
    "- vibes: only those their words ask for, else none.",
    '- budget: "budget" or "luxury", when they say, else "".',
  ].join("\n");
}

/**
 * The request as the model reads it. No answer when there is no key, or the
 * question fails or takes too long: the words then go to the notes as they are.
 */
export async function askForReading(
  text: string,
  today: string,
  language: SupportedLanguage,
  timeoutMs = TIMEOUT_MS
): Promise<{ answer: ReadingAnswer | null; costUsd: number }> {
  if (!process.env.GOOGLE_AI_API_KEY) return { answer: null, costUsd: 0 };
  const modelName = getModelForPurpose("request-reading");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      maxOutputTokens: 1024,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  try {
    const result = await withTimeout(model.generateContent(readingQuestion(text, today, language)), timeoutMs, "Reading");
    const usage = result.response.usageMetadata;
    recordGeminiUsage(modelName, usage);
    return { answer: JSON.parse(result.response.text()) as ReadingAnswer, costUsd: geminiCostUsd(modelName, usage) };
  } catch (err) {
    console.warn("[read-request] not read:", err instanceof Error ? err.message : String(err));
    return { answer: null, costUsd: 0 };
  }
}
