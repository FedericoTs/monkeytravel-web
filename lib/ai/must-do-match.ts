/**
 * Which must-dos a plan holds, by name. Pure and free of the model's client, so
 * the trip page can tell which of a guest's must-dos the plan holds as it is
 * edited; lib/ai/must-dos.ts puts the missing ones in.
 */
import { nameTokens, sameWord } from "@/lib/ai/assistant/saved-activities";

// What kind of thing a must-do is, not which one: "Ichiran ramen" is Ichiran, "Lake Como" is Como. In the four
// languages, written as nameTokens leaves them (no accents), plurals not made by an "s" or "es" spelled out.
const KINDS = new Set(
  (
    "temple palace park market museum tower bridge beach castle church cathedral garden village street square lake " +
    "mount mountain island waterfall falls glacier national cave river hill viewpoint observatory building site area " +
    "district center centre old town city quarter shopping shop store mall ramen sushi pizza restaurant cafe coffee bar " +
    "pub bakery hike hiking trek trekking ride boat cruise show concert mercado mercato marche museo museu musee playa " +
    "praia spiaggia plage iglesia chiesa igreja eglise catedral cattedrale parque parco jardin giardino castillo castello " +
    "castelo chateau plaza piazza praca calle rua puente ponte pont torre lago lac monte isla isola ilha " +
    "spa bath thermal terme termas onsen hammam tapas pintxos bocadillo gelato gelateria gelaterie pasticceria " +
    "pasticcerie pastelaria pasteleria panaderia padaria sorveteria heladeria dessert sweets doces dulces dolci pastry " +
    "pastries churros churreria mercatino mercatini mercadillo feira fiera flea citta cidade ciudad"
  ).split(" ")
);
// Words of a wish rather than of a name: "eat good food", "take cute pics", and a note beside a name ("if possible").
// In the four languages, as nameTokens leaves them; none is a word a place is known by.
const NOT_A_NAME = new Set(
  (
    "eat eating good best great nice food foods take cute pics pictures photos photo learn local culture cultural group " +
    "activities activity nature relax relaxing fun nightlife night kids kid family romantic views view sunset sunrise " +
    "sightseeing history historic art arts see try things places place experience experiences authentic traditional " +
    "hidden gems drinks drink party adventure outdoor outdoors day days some lots more many from for into " +
    "famous typical iconic popular cheap without much must optional maybe possible possibly permitting weather booked " +
    "book booking tickets ticket there morning afternoon evening half full wild wildlife christmas lights " +
    "conhecer provar comer fazer passear descobrir gastar melhores melhor principais famosos famosas tipicos tipicas " +
    "iconicos iconicas barato baratos barata baratas lugares lugar coisas sem muito muitos pouco locais luzes " +
    "conocer probar hacer pasear descubrir mejores mejor principales cosas sin mucho muchos poco los las una uno unos " +
    "unas luces navidad conoscere mangiare assaggiare provare vedere fare scoprire spendere migliori migliore principali " +
    "famosi famose tipici tipiche tipico tipica iconici iconiche economico economici luoghi luogo cose senza molto molti " +
    "pochi luci luminarie natale nei dei per"
  ).split(" ")
);
const isKind = (word: string) =>
  KINDS.has(word) || (word.endsWith("es") && KINDS.has(word.slice(0, -2))) || (word.endsWith("s") && KINDS.has(word.slice(0, -1)));
const notAName = (word: string) => NOT_A_NAME.has(word) || (word.endsWith("s") && NOT_A_NAME.has(word.slice(0, -1)));

/** One must-do per thing: "Buda, temple, capybara cafe" is three. */
function items(mustDos: string[]): string[] {
  return [...new Set(mustDos.flatMap((m) => m.split(/[,;/]|\s[-–]\s/)).map((m) => m.trim()).filter(Boolean))];
}

/** The words that tell a must-do apart; none for a wish ("eat good food") or a kind alone ("museums"). */
function tellingWords(mustDo: string): string[] {
  return nameTokens(mustDo).filter((word) => !isKind(word) && !notAName(word));
}

/**
 * A must-do's names: one typed with another name in brackets is either ("Hagia Sophia (Ayasofya)"), as the plan may
 * write one or the other. A note in brackets ("if possible") names nothing, having no telling words.
 */
function namesOf(mustDo: string): string[] {
  const inner = [...mustDo.matchAll(/\(([^)]*)\)/g)].map((match) => match[1]);
  return [mustDo.replace(/\([^)]*\)/g, " "), ...inner].map((name) => name.trim()).filter((name) => tellingWords(name).length > 0);
}

/** Whether one of these names has every one of the words, a letter off allowed. */
export function held(words: string[], names: string[][]): boolean {
  return names.some((name) => words.every((word) => name.some((n) => sameWord(word, n))));
}

/**
 * Tells a stop the traveller asked for by name from the rest of the plan. The stop's name has to hold the must-do's
 * whole name, a letter off allowed, not only the words that tell it apart: on a London trip those are "London" for
 * the Tower of London, and every stop with London in its name would pass. A wish ("eat good food") or a kind alone
 * ("museums") names none.
 */
export function askedByName(mustDos: string[] | undefined): (stop: { name?: string }) => boolean {
  const asked = items(mustDos ?? []).flatMap((mustDo) => namesOf(mustDo).map((name) => nameTokens(name)));
  return (stop) => asked.some((words) => held(words, [nameTokens(stop.name ?? "")]));
}

/**
 * The must-dos no activity of the plan holds. One is held when an activity's
 * name has every word that tells it apart, a letter off allowed: "gyeongbukgung
 * palace" is Gyeongbokgung Palace. A wish has no such word and is never
 * missing. Pure; unit-tested.
 */
export function missingMustDos(mustDos: string[], days: Array<{ activities?: Array<{ name?: string } | null> }>): string[] {
  const names = days.flatMap((d) => d.activities ?? []).map((a) => nameTokens(a?.name ?? ""));
  return items(mustDos).filter((mustDo) => {
    const alternatives = namesOf(mustDo);
    return alternatives.length > 0 && !alternatives.some((name) => held(tellingWords(name), names));
  });
}

/**
 * The must-dos still to ask for when part of a trip is written: the ones its
 * days don't hold (missingMustDos), and every wish, which no one stop
 * settles. One per thing. Pure; unit-tested.
 */
export function mustDosStillToPlan(mustDos: string[], days: Array<{ activities?: Array<{ name?: string } | null> }>): string[] {
  const missing = missingMustDos(mustDos, days);
  return items(mustDos).filter((mustDo) => namesOf(mustDo).length === 0 || missing.includes(mustDo));
}
