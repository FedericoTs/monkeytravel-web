/**
 * A changed day stays about as full as it was. Asked for something else on every day, the model can answer with one
 * place where a day had three, and the afternoon is empty. A day the change gave other places, with fewer sights than
 * before and three hours or more free, gets one more from the planner's own step for that (lib/ai/long-gaps.ts), chosen
 * to suit what they asked.
 *
 * Not when they want less in their days, a free day or something taken out, nor when they give a time: the free hours
 * can be what they asked for. A day that only lost places, and got none, is such a day too. Pure: the engine asks.
 */
import { longGaps, type DinnersToCome, type LongGap } from "@/lib/ai/long-gaps";
import { isDayStop, isMealStop } from "@/lib/trip/pace";
import type { Activity, ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { asksToTakeOut } from "./honesty";
import { asksForFreeDay, TELLS_TIME } from "./message-asks";

/** Lighter or slower days asked for, in the planner's languages. */
const LIGHTER = new RegExp(
  `(?<![\\p{L}])(?:${[
    // English
    "light(?:er)?", "slow(?:er|ly)?", "calm(?:er)?", "easier", "chill\\p{L}*", "relax\\p{L}*", "resting", "restful", "(?:to|some)\\s+rest", "tir(?:ed|ing)", "exhaust\\p{L}*",
    "packed", "rushed", "hectic", "busy", "downtime", "(?:less|fewer|too\\s+m(?:uch|any))\\s+(?:things|stops|places|activities|walking|to\\s+do)", "free\\s+time",
    // Italian, Spanish, Portuguese
    "legger[oaie]", "tranquil\\p{L}*", "calm[oaie]s?", "rilass\\p{L}*", "ripos\\p{L}*", "stan(?:c\\p{L}*|chi|che)", "lent[oaei]s?", "(?:meno|troppo|così)\\s+pien[oaie]",
    "liger[oa]s?", "relaj\\p{L}*", "descans\\p{L}*", "cansad\\p{L}*", "cansativ\\p{L}*", "cargad[oa]s?", "carregad[oa]s?",
    "(?:menos|tan|muy|demasiado|t[ãa]o|muito)\\s+(?:llen|chei)[oa]s?",
    "leves?", "devagar", "corrid[oa]s?", "tempo\\s+libero", "tiempo\\s+libre", "tempo\\s+livre",
    "(?:meno|menos|tropp[oaie]|demasiad[oa]s?|muit[oa]s?)\\s+(?:cose|attivit[àa]|tappe|cosas|actividades|paradas|coisas|atividades)",
  ].join("|")})(?![\\p{L}])`,
  "iu",
);

const isSight = (stop: Activity) => isDayStop(stop) && !isMealStop(stop);

/** The trip as it was and as the change leaves it, every day dated, and what they said, now and before a "yes". */
type Change = { before: ItineraryDay[]; changed: ItineraryDay[]; edits: DayEdit[]; said: string; message: string };

/** The free hours the change opened, one stretch a day, with the dinners still to come counted in. */
export function gapsOpened({ before, changed, edits, said, message }: Change, destination: string, pace: unknown, coming: DinnersToCome): LongGap[] {
  if (TELLS_TIME.test(said) || LIGHTER.test(said) || asksToTakeOut(message) || asksForFreeDay(message)) return [];
  const known = new Set(before.flatMap((d) => d.activities ?? []).map((a) => a.name));
  const thinned = new Set(
    edits
      .filter((edit) => {
        const had = (before.find((d) => d.day_number === edit.day_number)?.activities ?? []).filter(isSight);
        const has = edit.activities.filter(isSight);
        return has.length < had.length && has.some((a) => !known.has(a.name));
      })
      .map((edit) => edit.day_number),
  );
  const dates = new Set(changed.filter((d) => thinned.has(d.day_number)).map((d) => d.date));
  return dates.size === 0 ? [] : longGaps(changed, destination, pace, coming).filter((gap) => dates.has(gap.date));
}
