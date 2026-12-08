/**
 * "Two adults and our two kids, please plan for them", "the kids are 6 and 9": children coming, told to the
 * assistant once the plan is made. That is a change to make in the days (engine.ts asks the model once more for it),
 * not a detail to keep; and when nothing changes, the planner's reply names its own "Who's coming?" choice
 * (edit-reply.ts) instead of the general "I can't keep details like that".
 *
 * Only children said as company count: "2 kids", "with our children", "the kids are 9 and 12". A question ("what is
 * there for kids to do?") is answered as a question, and a "child-friendly" place is a place.
 */

const CHILDREN =
  "(?:kids?|children|child|toddlers?|bab(?:y|ies)|infants?|niñ[oa]s|hij[oa]s|beb[eé]s?|bambin[ie]|figli|neonat[oi]|crianças|filh[oa]s|beb[êe]s?)";
const COUNT = "(?:\\d+|a|one|two|three|four|five|dos|tres|cuatro|due|tre|quattro|dois|duas|três|quatro)";
const OWNER =
  "(?:(?:my|our|the|los|las|mis|nuestr[oa]s|i|le|miei|mie|nostr[ie]|os|as|meus|minhas|noss[oa]s)\\s+)?(?:\\d+\\s+)?";
/** A count of children, children as company, or children's ages. */
const TOLD = new RegExp(
  [
    // "2 kids", "two children", "dos niños", "due bambini", "duas crianças".
    `(?<![\\p{L}])${COUNT}\\s+${CHILDREN}(?![\\p{L}-])`,
    // "with our kids", "con los niños", "con i bambini", "com as crianças".
    `(?<![\\p{L}])(?:with|con|com)\\s+${OWNER}${CHILDREN}(?![\\p{L}-])`,
    // "the kids are 9 and 12", "niños de 6", "bambini di 6", "crianças de 7".
    `(?<![\\p{L}])${CHILDREN}\\s+(?:are|aged|ages|of|de|di|com)\\s+\\d`,
  ].join("|"),
  "iu"
);

/** Whether the message tells who's coming with children in it, rather than asking about them. */
export function tellsChildrenComing(message: string): boolean {
  const text = message.trim();
  if (!text || /\?\s*$/.test(text)) return false;
  return TOLD.test(text);
}
