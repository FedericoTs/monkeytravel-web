/**
 * "No private transfer, local transport only", "we don't have a car", "can we take the metro?": how they get from
 * stop to stop, which the plan doesn't hold. The trip page draws it, following its owner's "Getting around" switch
 * (components/trip/GettingAroundToggle.tsx). When the model's answer to such an ask claims a change or a memory it
 * doesn't have, the reply names the switch (edit-reply.ts) instead of the general "nothing changed".
 *
 * Only transport said as the way they travel counts: "by metro", "with local transport", "no car". A bus tour or a
 * tram ride is a stop, and an ask to add one on a day is about the plan.
 */
import { CAR_WAY, NO_CAR } from "./drive-rides";
import { dayMentioned } from "./day-target";
import { asksToAdd } from "./message-asks";

const TRANSPORT_WAY =
  /(?<![\p{L}])(?:public (?:transport|transit)|local transport|(?:by|take the|use the|using the|on the|with the) (?:metro|subway|underground|tube|trams?|bus(?:es)?|trains?|taxis?|ubers?)|private transfers?|transporte (?:p[uú]blico|local)|en (?:metro|tranv[ií]a|autob[uú]s|bus|taxi)|traslados? privados?|mezzi (?:pubblici|locali)|trasport[oi] (?:pubblic[oi]|local[ei])|in (?:metro|metropolitana|tram|autobus|bus|taxi)|con (?:la |i )?(?:metro|metropolitana|mezzi)|transfer privat[oi]|de (?:metr[oô]|[oô]nibus|bonde|t[aá]xi|uber)|transfers? privados?)(?![\p{L}])/iu;

/** Whether the message is about how they get between stops, not about a stop. */
export function asksAboutGettingAround(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  if (asksToAdd(text) && dayMentioned(text) !== undefined) return false;
  return NO_CAR.test(text) || CAR_WAY.test(text) || TRANSPORT_WAY.test(text);
}
