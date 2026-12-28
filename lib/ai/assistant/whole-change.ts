/**
 * A long change comes in parts, and its reply is written beside the first one: "the first 6 days" is the whole change by
 * the time they read it, so it says how many days that is. Pure.
 */
const NUMBER: Record<number, string> = { 4: "four|quattro|cuatro|quatro", 5: "five|cinque|cinco", 6: "six|sei|seis" };

/** The reply with the days of the whole change where it gave those of its first part, in the planner's languages. */
export function wholeChange(reply: string, first: number, days: number, trip: number): string {
  if (days <= first) return reply;
  const n = `(?:${[first, NUMBER[first]].filter(Boolean).join("|")})`;
  const whole = days === trip ? `all ${days} days` : `${days} days`;
  return reply
    .replace(new RegExp(`\\b(?:the\\s+)?first\\s+${n}\\s+days\\b`, "giu"), (said) => (/^[TF]/.test(said) ? whole.replace("all", "All") : whole))
    .replace(new RegExp(`\\b${n}(?=\\s+(?:new|[\\p{L}]+-[\\p{L}]+|fun|full|great|exciting|different|updated)(?:,?\\s+[\\p{L}-]+)?\\s+days\\b)`, "giu"), () => String(days))
    .replace(new RegExp(`(?<!\\p{L})(?:prim(?:i|eros|eiros)\\s+${n}|${n}\\s+prim(?:i|eros|eiros))(?=\\s+(?:giorni|d[ií]as)(?!\\p{L}))`, "giu"), () => String(days));
}
