/**
 * How long each drive of a route takes, asked in one short question. Worked out from the distance alone, a drive over
 * mountains and fjords came out far too short: Oslo to Bergen read as four and a half hours and takes seven. The plans'
 * own model knows the roads. No key, a failure or 6 s without an answer leave every drive to the estimate
 * (drive-rides.ts), which also turns down an answer no road allows.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { hopKey, type Hop } from "./drive-rides";

const TIMEOUT_MS = 6000;
const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    drives: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: { n: { type: SchemaType.INTEGER }, minutes: { type: SchemaType.INTEGER } },
        required: ["n", "minutes"],
      },
    },
  },
  required: ["drives"],
};

/** The minutes behind the wheel of each hop that was answered, by its key (hopKey). */
export async function askForDrives(hops: Hop[]): Promise<{ minutes: Map<string, number>; costUsd: number }> {
  const minutes = new Map<string, number>();
  if (hops.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { minutes, costUsd: 0 };
  const modelName = getModelForPurpose("transfers");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      maxOutputTokens: 1024,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  const question = [
    "For each of these drives, how many minutes behind the wheel does it take by the usual road, in normal daytime traffic, as a map's directions give it? Count a car ferry that is part of the usual road, and no other stops.",
    ...hops.map((hop, i) => `${i + 1}. ${hop.from} to ${hop.to}`),
  ].join("\n");
  try {
    const result = await withTimeout(model.generateContent(question), TIMEOUT_MS, "Drives");
    const usage = result.response.usageMetadata;
    recordGeminiUsage(modelName, usage);
    const { drives } = JSON.parse(result.response.text()) as { drives?: unknown };
    for (const drive of Array.isArray(drives) ? drives : []) {
      const { n, minutes: took } = (drive ?? {}) as { n?: unknown; minutes?: unknown };
      const hop = typeof n === "number" ? hops[n - 1] : undefined;
      if (hop && typeof took === "number" && took > 0) minutes.set(hopKey(hop), took);
    }
    return { minutes, costUsd: geminiCostUsd(modelName, usage) };
  } catch (err) {
    console.warn("[drives] not asked:", err instanceof Error ? err.message : String(err));
    return { minutes, costUsd: 0 };
  }
}
