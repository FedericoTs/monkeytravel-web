/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import type { ItineraryDay } from "@/types";
import enTrips from "@/messages/en/trips.json";
import esTrips from "@/messages/es/trips.json";
import itTrips from "@/messages/it/trips.json";
import ptTrips from "@/messages/pt/trips.json";
import { buildPrompt, GETTING_AROUND_WORDS, legsLine } from "./edit-prompt";
import { tripFactsLines } from "./trip-facts";
import { composeReply } from "./edit-reply";
import type { DayEdit } from "./edit-validation";
import { correctionFor, correctionWithRule } from "./engine";
import { asksForFewerDays, asksForMoreDays, asksToAdd, keepsEverything, listedPlaces, talksAboutDayCount } from "./message-asks";
import { keepSavedActivities, ownWords, takenOut } from "./saved-activities";
import { outsideTravelTimes, readTravelTimes } from "./travel-times";
import { asksToRemove, asksToTakeOut, replyLanguage, statedDayCounts, travelTimesNote } from "./honesty";

/**
 * The trip assistant should understand what a traveller means and do what
 * they asked, all of it, on the day they named. Cases from real conversations
 * and the replay set built from them.
 */

const act = (name: string, start_time = "10:00", extra: Record<string, unknown> = {}) =>
  ({ name, start_time, time_slot: "morning", duration_minutes: 90, ...extra }) as unknown as DayEdit["activities"][number];
const day = (n: number, names: string[]) =>
  ({ day_number: n, activities: names.map((x, i) => act(x, `${9 + 2 * i}:00`)) }) as unknown as ItineraryDay;
const edit = (n: number, names: string[]): DayEdit => ({
  day_number: n,
  summary: `Day ${n}`,
  activities: names.map((x, i) => act(x, `${10 + 2 * i}:30`)),
});

describe("keepSavedActivities", () => {
  const saved = [
    day(2, ["Explore Plaza Botero and Museo de Antioquia", "Lunch at Versalles Restaurante-Bar", "Explore Parque Berrío & Metropolitan Cathedral"]),
    day(4, ["National Museum of Ireland - Archaeology"]),
  ];

  it("keeps a saved activity the model only translated or reworded, at its new time", () => {
    const [out] = keepSavedActivities(saved, [
      edit(2, ["Plaza Botero y Museo de Antioquia", "Versalles Restaurante-Bar", "Parque Berrío y Metropolitan Cathedral", "Clase de Salsa en Dancefree"]),
    ]);
    expect(out.activities.map((a) => a.name)).toEqual([
      "Explore Plaza Botero and Museo de Antioquia",
      "Lunch at Versalles Restaurante-Bar",
      "Explore Parque Berrío & Metropolitan Cathedral",
      "Clase de Salsa en Dancefree",
    ]);
    expect(out.activities[0].start_time).toBe("10:30");
  });

  // A lunch in the Ribeira is not the "Ribeira walk".
  it("never takes a meal for a sight that shares its words", () => {
    const porto = [
      { day_number: 2, activities: [act("Ribeira walk", "16:00", { type: "attraction" }), act("Mercado do Bolhão", "11:00", { type: "market" })] },
    ] as unknown as ItineraryDay[];
    const lunch = (name: string) => act(name, "13:30", { type: "restaurant" });
    const [out] = keepSavedActivities(porto, [{ day_number: 2, summary: "", activities: [lunch("Almuerzo en la Ribeira"), act("Ribeira walk", "15:00", { type: "attraction" })] }]);
    expect(out.activities.map((a) => a.name)).toEqual(["Almuerzo en la Ribeira", "Ribeira walk"]);
    // A market is a place to eat: lunch there stays the saved visit.
    const [market] = keepSavedActivities(porto, [{ day_number: 2, summary: "", activities: [lunch("Almoço no Mercado do Bolhão")] }]);
    expect(market.activities[0].name).toBe("Mercado do Bolhão");
  });

  // Asked to add a stop to a Barcelona day, the model returned the day's first sight as "Barcelona: Sagrada Família":
  // a new stop of that name, the kept one's photo and details lost.
  it("keeps a saved stop the model put under the name of its place", () => {
    const barcelona = [
      { day_number: 1, activities: [act("Sagrada Família", "09:30", { id: "s1", type: "attraction" }), act("Lunch at Bar Mut", "13:10", { id: "s2", type: "restaurant" })] },
    ] as unknown as ItineraryDay[];
    const returned = (name: string) => edit(1, [name, "Lunch at Bar Mut", "Bunkers del Carmel"]);
    for (const name of ["Barcelona: Sagrada Família", "Sagrada Família, Barcelona", "Sagrada Família (Barcelona)", "Sagrada Família - Barcelona, Spain"]) {
      const [out] = keepSavedActivities(barcelona, [returned(name)], {}, "Barcelona, Spain");
      expect(out.activities.map((a) => [a.name, (a as { id?: string }).id])).toEqual([["Sagrada Família", "s1"], ["Lunch at Bar Mut", "s2"], ["Bunkers del Carmel", undefined]]);
      expect(out.activities[0].start_time).toBe("10:30");
    }
  });

  it("reads the place of a stop's own day, so a sight of another city's name stays another sight", () => {
    const route = [
      { day_number: 1, city: "Florence", activities: [act("Duomo", "09:30", { id: "f1", type: "attraction" })] },
      { day_number: 2, city: "Milan", activities: [act("Castello Sforzesco", "10:00", { id: "m1", type: "attraction" })] },
    ] as unknown as ItineraryDay[];
    const [out] = keepSavedActivities(route, [edit(2, ["Milan: Duomo", "Milan: Castello Sforzesco"])], {}, "Florence & Milan, Italy");
    expect(out.activities.map((a) => [a.name, (a as { id?: string }).id])).toEqual([["Milan: Duomo", undefined], ["Castello Sforzesco", "m1"]]);
  });

  it("leaves a name whose place words are part of it, and a place given without a stop", () => {
    const rome = [{ day_number: 3, activities: [act("Piazza Navona", "10:00", { id: "r1", type: "attraction" })] }] as unknown as ItineraryDay[];
    const [part] = keepSavedActivities(rome, [edit(3, ["Rome: a walk through the Ghetto"])], {}, "Rome, Italy");
    expect(part.activities[0].name).toBe("Rome: a walk through the Ghetto");
    const [bare] = keepSavedActivities(rome, [edit(3, ["Rome"])], {}, "Rome, Italy");
    expect(bare.activities[0].name).toBe("Rome");
  });

  it("does not mistake a different place that shares a few words", () => {
    const [out] = keepSavedActivities(saved, [edit(4, ["National Gallery of Ireland"])]);
    expect(out.activities[0].name).toBe("National Gallery of Ireland");
  });

  it("knows a name put in the reader's language", () => {
    const [out] = keepSavedActivities(saved, [edit(2, ["Parque Berrío y Catedral Metropolitana", "Clase de Salsa"])]);
    expect(out.activities.map((a) => a.name)).toEqual(["Explore Parque Berrío & Metropolitan Cathedral", "Clase de Salsa"]);
  });

  it("keeps a note the reply or the request is about, and the saved description otherwise", () => {
    const lunch = [{ day_number: 2, activities: [act("Lunch at Versalles Restaurante-Bar", "13:00", { description: "Historic bandeja paisa" })] }] as unknown as ItineraryDay[];
    const noted = edit(2, ["Lunch at Versalles Restaurante-Bar"]);
    noted.activities[0] = { ...noted.activities[0], description: "Ask for the vegetarian bandeja" };
    const [talked] = keepSavedActivities(lunch, [noted], { reply: "At Versalles, ask for the vegetarian bandeja." });
    expect(talked.activities[0].description).toBe("Ask for the vegetarian bandeja");
    const [echoed] = keepSavedActivities(lunch, [noted], { reply: "¡Entendido!", message: "mi esposa es vegetariana" });
    expect(echoed.activities[0].description).toBe("Ask for the vegetarian bandeja");
    const [quiet] = keepSavedActivities(lunch, [noted], { reply: "Added a salsa class on day 2.", message: "add a salsa class on day 2" });
    expect(quiet.activities[0].description).toBe("Historic bandeja paisa");
  });

  it("keeps a change that adds a word of its own", () => {
    const [out] = keepSavedActivities([day(1, ["Sagrada Familia"])], [edit(1, ["Guided tour of Sagrada Familia"])]);
    expect(out.activities[0].name).toBe("Guided tour of Sagrada Familia");
  });

  it("uses each saved activity once", () => {
    const [out] = keepSavedActivities(saved, [edit(2, ["Versalles Restaurante-Bar", "Versalles Restaurante-Bar"])]);
    expect(out.activities.map((a) => a.name)).toEqual(["Lunch at Versalles Restaurante-Bar", "Versalles Restaurante-Bar"]);
  });
});

describe("takenOut", () => {
  it("names what a change drops, and not what it moved to another edited day", () => {
    const days = [day(1, ["Guinness Storehouse", "Dublin Castle"]), day(2, ["Howth Cliff Walk"])];
    const edits = [edit(1, ["Dublin Castle", "Jameson Distillery Bow St."]), edit(2, ["Howth Cliff Walk", "Guinness Storehouse"])];
    expect(takenOut(days, edits)).toEqual([]);
    expect(takenOut(days, [edit(1, ["Dublin Castle", "Jameson Distillery Bow St."])])).toEqual(["Guinness Storehouse"]);
  });

  it("leaves out of the note what the reply already named, even loosely", () => {
    const base = { lockedDays: [], lengthRefused: false, locale: "es", currentDays: 5, autoApplied: true, edits: [edit(5, ["Viaje a Montserrat"])] };
    const reply = "¡Claro! Para incluir Montserrat he reemplazado las actividades de Gràcia y Casa Batlló.";
    const takenOutNames = ["Explore Gràcia Neighborhood", "Lunch at Con Gracia", "Casa Batlló"];
    expect(composeReply({ ...base, reply, takenOut: takenOutNames })).toBe(reply);
    const beach = composeReply({ ...base, reply: "He añadido el SUP en Barceloneta.", takenOut: ["Relax at Barceloneta Beach & Port Olímpic"] });
    expect(beach).toContain("(Este cambio quita: Relax at Barceloneta Beach & Port Olímpic.)");
  });

  it("does not count a split, a translation or a repeat as taken out", () => {
    const istanbul = [day(1, ["Check-in to Hotel & Explore Sultanahmet Square", "Dinner at Tarihi Yarımada"])];
    const split = edit(1, ["Check-in to Hotel", "Explore Sultanahmet Square", "Dinner at Tarihi Yarımada", "Hagia Sophia at night"]);
    expect(takenOut(istanbul, [split])).toEqual([]);
    const medellin = [day(2, ["Explore Parque Berrío & Metropolitan Cathedral"])];
    expect(takenOut(medellin, [edit(2, ["Parque Berrío y Catedral Metropolitana", "Clase de Salsa"])])).toEqual([]);
    const dublin = [day(1, ["Guinness Storehouse"]), day(2, ["Guinness Storehouse", "Dublinia"])];
    expect(takenOut(dublin, [edit(2, ["Jameson Distillery Bow St.", "Dublinia"])])).toEqual([]);
  });

  it("is said in the reply unless the traveller asked for removals or the reply names it", () => {
    const base = { lockedDays: [], lengthRefused: false, locale: "en", currentDays: 2, edits: [edit(2, ["Jameson Distillery Bow St."])] };
    expect(composeReply({ ...base, reply: "Here's day 2 with the Jameson tour.", takenOut: ["Guinness Storehouse"] })).toBe(
      "Here's day 2 with the Jameson tour. (This change takes out: Guinness Storehouse.)"
    );
    expect(composeReply({ ...base, autoApplied: true, reply: "Swapped the Guinness Storehouse for Jameson.", takenOut: ["Guinness Storehouse"] })).toBe(
      "Swapped the Guinness Storehouse for Jameson."
    );
    expect(asksToRemove("take out all restaurants")).toBe(true);
    expect(asksToRemove("quita todos los restaurantes")).toBe(true);
    expect(asksToRemove("add a Jameson whiskey distillery tour")).toBe(false);
  });

  // A live London change dropped Oxford Street, and the note didn't name it:
  // "Street" was in Broadwick Street, which the reply named.
  it("counts a place as named only by its own words, not ones many places share or the trip's place", () => {
    const base = {
      lockedDays: [],
      lengthRefused: false,
      locale: "en",
      currentDays: 4,
      autoApplied: true,
      destination: "London, United Kingdom",
      edits: [edit(1, ["Broadwick Street", "Neal's Yard"])],
    };
    expect(composeReply({ ...base, reply: "Here's Day 1 with Broadwick Street and Neal's Yard.", takenOut: ["Oxford Street"] })).toBe(
      "Here's Day 1 with Broadwick Street and Neal's Yard. (This change takes out: Oxford Street.)",
    );
    expect(composeReply({ ...base, reply: "It's a West End walk now, with the Science Museum later.", takenOut: ["British Museum"] })).toContain(
      "(This change takes out: British Museum.)",
    );
    expect(composeReply({ ...base, reply: "It's your London walk now.", takenOut: ["Chinatown London"] })).toContain("(This change takes out: Chinatown London.)");
    // A name of shared words only is named in full.
    expect(composeReply({ ...base, reply: "It ends at Tower Bridge.", takenOut: ["Tower of London"] })).toContain("(This change takes out: Tower of London.)");
    expect(composeReply({ ...base, reply: "I swapped the Tower of London for a river cruise.", takenOut: ["Tower of London"] })).toBe(
      "I swapped the Tower of London for a river cruise.",
    );
    // Its own words still count, said loosely.
    expect(composeReply({ ...base, reply: "I swapped the History Museum for a pub lunch.", takenOut: ["Natural History Museum"] })).toBe(
      "I swapped the History Museum for a pub lunch.",
    );
    // Without the trip's place, its words are a name's own like any other.
    expect(composeReply({ ...base, destination: undefined, reply: "It's your London walk now.", takenOut: ["Chinatown London"] })).toBe("It's your London walk now.");
  });

  it("finds a name's own words in every language", () => {
    expect(ownWords("Museo del Prado")).toEqual(["prado"]);
    expect(ownWords("Piazza Navona")).toEqual(["navona"]);
    expect(ownWords("Rua Augusta", "Lisbon, Portugal")).toEqual(["augusta"]);
    expect(ownWords("Mercado de San Miguel", "Madrid, Spain")).toEqual(["miguel"]);
    expect(ownWords("Chinatown London", "London, United Kingdom")).toEqual(["chinatown"]);
    // The trip's place in another language is the same place.
    expect(ownWords("Mercado de Lisboa", "Lisbon, Portugal")).toEqual([]);
    expect(ownWords("Tower of London", "London, United Kingdom")).toEqual([]);
  });
});

describe("what must stay", () => {
  it("is not a request to remove it", () => {
    // From a real conversation: the drafts kept swapping out this dinner.
    expect(asksToRemove("coloque em outro dia, não substitua o jantar na Choperia Brahma")).toBe(false);
    expect(asksToRemove("não remova nada que já esteja planejado, somente adicione")).toBe(false);
    expect(asksToRemove("Não quero que você remova nada do que já está")).toBe(false);
    expect(asksToRemove("add a jazz bar but don't replace the dinner")).toBe(false);
    expect(asksToRemove("añade una cena sin quitar nada")).toBe(false);
    expect(asksToRemove("aggiungi una cena senza togliere niente")).toBe(false);
    // A removal asked for is still one, next to something kept.
    expect(asksToRemove("don't change day 2, but replace the museum with a park")).toBe(true);
    expect(asksToRemove("a day without museums")).toBe(true);
    expect(asksToRemove("não quero mais o museu, substitua por um parque")).toBe(true);
    expect(asksToRemove("No, cambia el museo por un parque")).toBe(true);
  });

  // A slip on remove's last key still asks for it to go: read as "only add", the place stayed.
  it("asks for a removal however its last key was hit", () => {
    expect(asksToRemove("the night market, removw it and add a boat tour")).toBe(true);
    expect(asksToRemove("removr the night market")).toBe(true);
    expect(asksToRemove("remov the night market and add a boat tour")).toBe(true);
    expect(asksToTakeOut("removw the night market")).toBe(true);
    // Something already gone isn't asked to go, and a remote place is no removal.
    expect(asksToRemove("you removed the night market, add it back")).toBe(false);
    expect(asksToRemove("its removal was a mistake, add it back")).toBe(false);
    expect(asksToRemove("add a remote beach on day 2")).toBe(false);
    // Nor is what must stay, however it's typed.
    expect(asksToRemove("add a boat tour but don't removw anything")).toBe(false);
    expect(keepsEverything("add a boat tour, dont removw anything")).toBe(true);
  });

  // From a real conversation: a regroup asked "instead of jumping around".
  it("nor is how to plan it", () => {
    expect(asksToRemove("cluster the itinerary by areas to explore instead of jumping around different areas")).toBe(false);
    expect(asksToRemove("group the days by area instead of going back and forth")).toBe(false);
    expect(asksToRemove("agrupa los días por zonas en vez de ir de un lado a otro")).toBe(false);
    expect(asksToRemove("raggruppa per zone invece di andare avanti e indietro")).toBe(false);
    expect(asksToRemove("agrupe por bairros em vez de ficar indo e voltando")).toBe(false);
    // A place instead of another is still a swap.
    expect(asksToRemove("the Orsay instead of the Louvre")).toBe(true);
    expect(asksToRemove("go to the Orsay instead of going to the Louvre")).toBe(true);
    expect(asksToRemove("cluster by areas and drop the museums instead of jumping around")).toBe(true);
  });

  // "Would you like me to replace them with Seoul attractions?" "Yes, replace them."
  it("goes for good only when they say so, not on a swap", () => {
    expect(asksToTakeOut("remove the busan sights from the seoul days")).toBe(true);
    expect(asksToTakeOut("take out all restaurants")).toBe(true);
    expect(asksToTakeOut("quita los museos")).toBe(true);
    expect(asksToTakeOut("togli il museo")).toBe(true);
    expect(asksToTakeOut("yes, replace them with seoul sights")).toBe(false);
    expect(asksToTakeOut("swap the museum for a park")).toBe(false);
    expect(asksToTakeOut("the Orsay instead of the Louvre")).toBe(false);
    expect(asksToTakeOut("why are there busan sights in seoul?")).toBe(false);
    expect(asksToTakeOut("add a dinner but don't remove anything")).toBe(false);
    expect(asksToTakeOut("cluster it by areas instead of jumping around")).toBe(false);
  });

  it("holds for the whole request when they say to keep everything", () => {
    expect(keepsEverything("vou pedir para você adicionar alguns restaurantes. não remova nada que já esteja planejado")).toBe(true);
    expect(keepsEverything("somente adicione em dias que ficarem mais apropriados")).toBe(true);
    expect(keepsEverything("add these bars, don't remove anything")).toBe(true);
    expect(keepsEverything("just add them where they fit")).toBe(true);
    expect(keepsEverything("añádelos sin quitar nada")).toBe(true);
    expect(keepsEverything("non togliere niente, aggiungi solo questi")).toBe(true);
    expect(keepsEverything("add a museum on day 2")).toBe(false);
    expect(keepsEverything("remove the museum on day 2")).toBe(false);
  });
});

const TEN =
  "izakaya tanuki, o senhor restaurante, baraquias restaurante, dhoosushi, madalosso restaurante, park do churrasco restaurante, cantina do délio, zefy diner, bar do alemao e lett's road. Eles podem ser opção para almoço ou jantar.";

describe("listedPlaces", () => {
  it("reads the places of a list, the last two joined by and, without their article", () => {
    expect(listedPlaces(TEN)).toEqual([
      "izakaya tanuki",
      "senhor restaurante",
      "baraquias restaurante",
      "dhoosushi",
      "madalosso restaurante",
      "park do churrasco restaurante",
      "cantina do délio",
      "zefy diner",
      "bar do alemao",
      "lett's road",
    ]);
    expect(listedPlaces("Add Bar Basso, Nottingham Forest and Camparino in Galleria")).toEqual(["Bar Basso", "Nottingham Forest", "Camparino in Galleria"]);
  });

  it("finds none in a message without a list", () => {
    expect(listedPlaces("add a cooking class on day 2")).toEqual([]);
    expect(listedPlaces("add Madalosso and Zefy Diner")).toEqual([]);
    expect(listedPlaces("I'd like more time at the beach, less driving, and earlier dinners because we travel with a toddler who sleeps early")).toEqual([]);
    expect(listedPlaces("We want slow mornings, long lunches by the sea, and no early starts at all please")).toEqual([]);
  });
});

describe("asksToAdd", () => {
  it("hears a polite or formal ask, as Brazilian and Spanish travellers write it", () => {
    for (const ask of ["adicione um restaurante no primeiro dia", "coloque em outro dia", "acrescente um bar", "inclua o museu", "añada una cena", "agregue un bar", "incluya el museo", "aggiunga una cena", "metta il museo il giorno 2"]) {
      expect(asksToAdd(ask), ask).toBe(true);
    }
    expect(asksToAdd("o que tem para fazer à noite?")).toBe(false);
  });
});

describe("a terse claim on a change waiting for Apply", () => {
  const base = { lockedDays: [], lengthRefused: false, locale: "en", currentDays: 2, edits: [edit(2, ["Jameson Distillery Bow St."])] };

  it("says it isn't applied yet, as it does for a longer one", () => {
    expect(composeReply({ ...base, reply: "Added a Jameson tour to Day 2." })).toMatch(/^Not applied yet: .* Added a Jameson tour to Day 2\.$/);
    expect(composeReply({ ...base, reply: "I've added a Jameson tour to Day 2." })).toMatch(/^Not applied yet: .* I've added a Jameson tour to Day 2\.$/);
  });

  it("is left as it is once the change is applied", () => {
    expect(composeReply({ ...base, autoApplied: true, reply: "Added a Jameson tour to Day 2." })).toBe("Added a Jameson tour to Day 2.");
  });
});

describe("a terse claim with nothing prepared", () => {
  it("gives way to the truth", () => {
    const reply = composeReply({ lockedDays: [], lengthRefused: false, locale: "en", currentDays: 2, edits: [], reply: "Added a Jameson tour to Day 2." });
    expect(reply).not.toContain("Added a Jameson");
  });
});

describe("replyLanguage", () => {
  it.each([
    ["¡Entendido! He ajustado el plan para que tu esposa tenga opciones vegetarianas.", "es"],
    ["Ecco il calcolo completo del costo totale per il tuo viaggio.", "it"],
    ["Pronto! Adicionei a aula de salsa no dia 2, com mais tempo para o jantar.", "pt"],
    ["Here's day 2 with the Jameson tour added.", "en"],
  ])("reads %s", (text, language) => {
    expect(replyLanguage(text)).toBe(language);
  });

  it("is unsure of a word or two", () => {
    expect(replyLanguage("Done.")).toBeUndefined();
  });

  it("puts the note in the reply's language, not the plan's", () => {
    const out = composeReply({
      reply: "¡Listo! He añadido una clase de salsa para la noche del día 2.",
      edits: [edit(2, ["Salsa"])],
      lockedDays: [],
      lengthRefused: false,
      locale: "en",
      currentDays: 2,
      takenOut: ["Guinness Storehouse"],
    });
    expect(out).toContain("(Este cambio quita: Guinness Storehouse.)");
  });
});

// "Isn't 28 Nov to 6 Dec 8 days instead of 9?" got "You're totally right!", and
// "count, it's 8" a trip cut to 8 days. Dates of a 9-day trip, 8 nights.
const ALGARVE = Array.from({ length: 9 }, (_, i) => ({
  day_number: i + 1,
  date: i < 3 ? `2026-11-${28 + i}` : `2026-12-0${i - 2}`,
  activities: [act(`Algarve ${i + 1}`)],
})) as unknown as ItineraryDay[];

describe("how long the trip is", () => {
  it.each([
    "please make it 8 days, remove the last day",
    "can we shorten the trip",
    "drop the last day",
    "one day less",
    "I need an 8 day one",
    "togli l'ultimo giorno",
    "un día menos",
    "quita un día",
    "tira o último dia",
    "pode encurtar a viagem?",
    "we leave a day earlier",
    "let's end the trip on the 5th",
    "partiamo un giorno prima",
    "take day 3 out",
    "can you take out the last day",
    "please take the final day away",
    "we don't need day 4 anymore",
    "I dont need the 6th day",
    "we do not need the last 2 days",
    "cancel day 2, the rest is fine",
    "get rid of the last day",
    "scrap the 3rd day",
    "ditch the final day",
    "no need for day 6",
    "saca el día 4",
    "no necesitamos el último día",
    "no hace falta el día 5",
    "saquen el último día",
    "corta el último día",
    "non abbiamo bisogno del giorno 3",
    "leva il giorno 3",
    "non ci serve l'ultimo giorno",
    "taglia l'ultimo giorno",
    "corta o dia 3",
    "não precisamos do último dia",
    "I'm only there for a day",
    "solo ci stiamo due giorni, solo due giorni",
    "estaremos sólo dos días",
    "vou ficar só um dia",
  ])("hears a shorter trip asked for: %s", (text) => {
    expect(asksForFewerDays(text)).toBe(true);
  });

  it.each([
    "No in this chat here, count, it's 8",
    "Count em, day by day",
    "Count",
    "add a museum on day 2",
    "make day 3 lighter",
    "I don't need a car on day 2",
    "take a day off in the middle",
    "just a day trip to the coast",
    "only museums on day 2",
    "tagliatelle on day 2 please",
  ])(
    "hears no shorter trip in: %s",
    (text) => {
      expect(asksForFewerDays(text)).toBe(false);
    },
  );

  // A week is a length too: "cut a week" was a shorter trip nobody asked for, so the trip kept every day.
  it.each([
    "cut a week",
    "remove the last week",
    "we leave a week earlier",
    "one week less",
    "make it 2 weeks",
    "we don't need the second week",
    "quita una semana",
    "una semana menos",
    "togli una settimana",
    "una settimana in meno",
    "tira uma semana",
    "uma semana a menos",
  ])("hears a shorter trip asked for in weeks: %s", (text) => {
    expect(asksForFewerDays(text)).toBe(true);
  });

  it.each(["add a museum next week", "the week before Christmas", "llegamos la semana antes de Navidad", "we took a week off work for this"])(
    "hears no shorter trip in: %s",
    (text) => {
      expect(asksForFewerDays(text)).toBe(false);
    },
  );

  it("knows when the count is in question", () => {
    for (const m of ["Also kind if confused isn't 28 nov to 6 dec 8 days instead of 9 days?", "Still 9 days?", "Count", "No in this chat here, count, it's 8", "how many nights is it", "quanti giorni sono?", "¿cuántos días son?"]) {
      expect(talksAboutDayCount(m), m).toBe(true);
    }
    for (const m of ["add a museum on day 2", "make day 3 lighter", "we land at 17:15"]) expect(talksAboutDayCount(m), m).toBe(false);
  });

  it("reads the count a reply gives, and not an offer", () => {
    expect(statedDayCounts("You're totally right! From November 28 to December 6 is indeed 8 days total.")).toEqual([8, 8]);
    expect(statedDayCounts("Yes, November 28 to December 6 is 9 days in total (Day 1 through Day 9)!")).toEqual([9, 9]);
    expect(statedDayCounts("You're right, let's count it as 8 days!")).toEqual([8]);
    expect(statedDayCounts("It's 9 days and 8 nights.")).toEqual([9]);
    expect(statedDayCounts("Del 28 de noviembre al 6 de diciembre son 9 días.")).toEqual([9]);
    expect(statedDayCounts("Dal 28 novembre al 6 dicembre sono 9 giorni.")).toEqual([9]);
    expect(statedDayCounts("De 28 de novembro a 6 de dezembro são 9 dias.")).toEqual([9]);
    expect(statedDayCounts("Would you like an 8-day trip instead? I can end it on December 5.")).toEqual([]);
  });

  it("asks again when a reply cuts days nobody asked to cut, or gives another count", () => {
    const told = { days: ALGARVE, startDate: "2026-11-28" };
    const cut = correctionFor({ ...told, message: "No in this chat here, count, it's 8" }, { reply: "I've adjusted your itinerary to 8 days.", edits: [], tripLength: 8 });
    expect(cut).toContain("The trip is Sat, 28 Nov 2026 to Sun, 6 Dec 2026: 9 days and 8 nights, Day 1 to Day 9.");
    expect(cut).toContain("Your edits make the trip shorter, which they didn't ask for.");
    expect(cut).toContain("say kindly that 9 days are 8 nights");
    const agreed = { reply: "You're totally right! From November 28 to December 6 is indeed 8 days total.", edits: [] };
    expect(correctionFor({ ...told, message: "isn't 28 nov to 6 dec 8 days instead of 9 days?" }, agreed)).toContain('Your "reply" gives it another number of days.');
    // Asked for, or agreed to when offered, a shorter trip is a change.
    expect(correctionFor({ ...told, message: "please make it 8 days, remove the last day" }, { reply: "Your trip now ends on December 5.", edits: [], tripLength: 8 })).toBeNull();
    expect(correctionFor({ ...told, message: "we don't need day 9. cancel it." }, { reply: "Your trip now ends on December 5.", edits: [], tripLength: 8 })).toBeNull();
    const offer = { role: "assistant" as const, text: "Would you like me to remove the last day and shorten your trip to 8 days?" };
    expect(correctionFor({ ...told, message: "yes", history: [offer] }, { reply: "Done: 8 days, ending December 5.", edits: [], tripLength: 8 })).toBeNull();
    // The right count, or a count nobody asked about, needs nothing.
    expect(correctionFor({ ...told, message: "Still 9 days?" }, { reply: "Yes, it's 9 days and 8 nights.", edits: [] })).toBeNull();
    expect(correctionFor({ ...told, message: "what's the best beach?" }, { reply: "Praia da Marinha. A 2-day stay there is 2 days well spent.", edits: [] })).toBeNull();
  });
});

describe("asksForMoreDays", () => {
  it.each([
    "add 2 more days",
    "Add 1 more day at the end of the trip and set trip_length to 8",
    "can we extend the trip by one night",
    "agrega un día más",
    "aggiungi 2 giorni in più",
    "mais um dia em Lisboa",
    "make it 9 days",
    "add another day",
    "add a day after Rome",
    "aggiungi un altro giorno a Firenze",
    "un día más en Sevilla",
    "dos noches más",
    "um dia a mais no Porto",
  ])("hears a request for more days: %s", (text) => {
    expect(asksForMoreDays(text)).toBe(true);
  });

  // "Add a week in X" was heard as a lengthening nobody asked for: the trip kept its days and lost a city instead.
  it.each([
    "Add a week in Seville",
    "one more week please",
    "can we extend the trip by two weeks",
    "add 2 weeks in Thailand",
    "make it 3 weeks",
    "agrega una semana en Granada",
    "una semana más en Granada",
    "aggiungi una settimana a Napoli",
    "una settimana in più",
    "mais uma semana no Rio",
    "uma semana a mais em Lisboa",
  ])("hears a request for more weeks: %s", (text) => {
    expect(asksForMoreDays(text)).toBe(true);
  });

  it.each([
    "we arrive next week",
    "every week a market opens there",
    "the week before Christmas",
    "add a museum this week",
    "agrega una cena la primera semana",
    "aggiungi un museo la prossima settimana",
    "adicione um jantar na próxima semana",
    "son dos semanas más o menos",
  ])("hears no more weeks in: %s", (text) => {
    expect(asksForMoreDays(text)).toBe(false);
  });

  // A night of the trip, said the way the language says it: "la última noche", "l'ultima notte".
  it.each([
    "añade una cena la última noche",
    "aggiungi una cena l'ultima notte",
    "aggiungi una cena la seconda notte",
    "aggiungi un aperitivo questa settimana",
    "adicione um jantar na primeira noite",
    "agrega una cena esta noche",
    "haz los días más tranquilos",
  ])("hears a night or week of the trip, or calmer days, not more days, in: %s", (text) => {
    expect(asksForMoreDays(text)).toBe(false);
  });

  it.each(["add hakone", "include Cascais and Óbidos", "agrega otra excursión de un día", "add a day trip to Sintra"])(
    "hears none in: %s",
    (text) => {
      expect(asksForMoreDays(text)).toBe(false);
    }
  );

  // A day of the trip, by its number or as the last one, is where the change goes.
  it.each([
    "add a gelato stop on day 1",
    "add dinner to day 3, near the hotel",
    "aggiungi una cena al giorno 3",
    "agrega un museo el día 2",
    "adicione um jantar no dia 4",
    "add a museum on the last day",
    "aggiungi un aperitivo l'ultimo giorno",
    "añade una cena el último día",
  ])("hears a day of the trip, not more days, in: %s", (text) => {
    expect(asksForMoreDays(text)).toBe(false);
  });

  it("hears a day the trip doesn't have yet as more days", () => {
    expect(asksForMoreDays("add day 6 in Pisa", 5)).toBe(true);
    expect(asksForMoreDays("aggiungi il giorno 6 a Pisa", 5)).toBe(true);
    expect(asksForMoreDays("add a gelato stop on day 5", 5)).toBe(false);
    // Without the trip's length, a day by its number is one of the trip's.
    expect(asksForMoreDays("add day 6 in Pisa")).toBe(false);
  });
});

describe("correctionFor", () => {
  const days = [day(1, ["A"]), day(2, ["B"]), day(3, ["C"]), day(4, ["D"]), day(5, ["E"])];

  it("sends a longer trip whose days didn't come back for them", () => {
    const message = "add 2 more days in Hoi An";
    const claimed = { reply: "I've added two extra days in Hoi An.", edits: [edit(3, ["C", "New"])] };
    expect(correctionFor({ message, days }, claimed)).toContain('"trip_length"');
    // Nothing prepared at all, same claim.
    expect(correctionFor({ message, days }, { ...claimed, edits: [] })).toContain('"trip_length"');
    // It asked for a longer trip without the new last days: the reply needn't say so.
    const refused = { reply: "Here are days in Hoi An.", edits: [edit(3, ["C", "New"])], lengthRefused: true };
    expect(correctionFor({ message, days }, refused)).toContain('"trip_length"');
    // The trip did get longer.
    expect(correctionFor({ message, days }, { ...claimed, tripLength: 7, edits: [edit(6, ["New"]), edit(7, ["New"])] })).toBeNull();
    // The reply doesn't claim one: it fits the days in, or says it can't.
    expect(correctionFor({ message, days }, { ...claimed, reply: "Day 3 now has more of Hoi An instead." })).toBeNull();
    // Nobody asked for more days. A shorter trip that would lose a fixed plan is refused the same way.
    expect(correctionFor({ message: "make day 3 about Hoi An", days }, claimed)).toBeNull();
    expect(correctionFor({ message: "make the trip shorter", days }, refused)).toBeNull();
    // Only the owner may add days.
    expect(correctionFor({ message, days, canAddDays: false }, claimed)).toBeNull();
    expect(correctionFor({ message, days, canAddDays: false }, refused)).toBeNull();
  });

  // Through several cities, the new days go after the last day: no part can move a later city's days along.
  it("asks for a longer trip's new days after the last day on a trip through several cities", () => {
    const message = "add 2 more days in Hue";
    const claimed = { reply: "I've added two extra days in Hue.", edits: [edit(3, ["C", "New"])] };
    const route = days.map((d, i) => ({ ...d, city: i < 3 ? "Hue" : "Hoi An" }));
    const asked = correctionFor({ message, days: route }, claimed) ?? "";
    expect(asked).toContain("new days go after the last day, each city's days staying where they are");
    expect(asked).not.toContain("move the later days along");
    expect(correctionFor({ message, days }, claimed)).toContain("new days in the middle of the trip move the later days along");
  });

  // "Add 2 more days" came back as two new days after the last, which stayed the day they leave: a morning and the way
  // to the airport, no dinner, now in the middle of the trip.
  it("sends a longer trip back for the day it was planned to leave on, when the new days go after it", () => {
    const dined = (n: number) =>
      ({ day_number: n, activities: [act("Belém Tower", "10:00"), act("Taberna da Rua das Flores", "19:30", { type: "restaurant" })] }) as unknown as ItineraryDay;
    const last = { day_number: 4, activities: [act("LX Factory", "09:00"), act("Transfer to the airport", "13:00", { type: "transport" })] } as unknown as ItineraryDay;
    const lisbon = [dined(1), dined(2), dined(3), last];
    const message = "add 2 more days";
    const longer = { reply: "I've added two more days.", tripLength: 6, edits: [edit(5, ["Sintra"]), edit(6, ["Cascais"])] };
    const asked = correctionFor({ message, days: lisbon }, longer) ?? "";
    expect(asked).toContain("Day 4 was planned as the day they leave");
    expect(asked).toContain("its afternoon and evening planned like the other days, with dinner");
    expect(asked).toContain("the way out (to the airport or station, the check-out) goes on the new last day");
    // Day 4 came back as it was: still the day they leave.
    const same: DayEdit = { day_number: 4, summary: "Day 4", activities: last.activities as unknown as DayEdit["activities"] };
    expect(correctionFor({ message, days: lisbon }, { ...longer, edits: [same, ...longer.edits] })).toContain("Day 4 was planned");
    // A last day planned short, a morning and lunch with no way home on it, that came back as it was.
    const short = { day_number: 4, activities: [act("LX Factory", "09:00"), act("A Brasileira", "12:00", { type: "restaurant" })] } as unknown as ItineraryDay;
    const asItWas: DayEdit = { day_number: 4, summary: "Day 4", activities: short.activities as unknown as DayEdit["activities"] };
    expect(correctionFor({ message, days: [dined(1), dined(2), dined(3), short] }, { ...longer, edits: [asItWas, ...longer.edits] })).toContain(
      "Day 4 was planned",
    );
    // Day 4 came back planned through the evening, the way out on the new last day; or it is listed for a later part.
    const filled = [edit(4, ["LX Factory", "Gulbenkian Museum", "Cervejaria Ramiro"]), edit(5, ["Sintra"]), edit(6, ["Cascais", "Transfer to the airport"])];
    expect(correctionFor({ message, days: lisbon }, { ...longer, edits: filled })).toBeNull();
    expect(correctionFor({ message, days: lisbon }, { ...longer, moreDays: [4] })).toBeNull();
    // Day 4 came back with an evening but still holding the way to the airport, now in the middle of the trip.
    const stays = [edit(4, ["LX Factory", "Transfer to the airport", "Cervejaria Ramiro"]), edit(5, ["Sintra"]), edit(6, ["Cascais"])];
    expect(correctionFor({ message, days: lisbon }, { ...longer, edits: stays })).toContain("Day 4 was planned");
    // Its last day has dinner like the others: nothing tells it apart.
    expect(correctionFor({ message, days: [dined(1), dined(2), dined(3), dined(4)] }, longer)).toBeNull();
    // Not a longer trip, nor one kept as long.
    expect(correctionFor({ message: "make day 2 lighter", days: lisbon }, { reply: "Day 2 is lighter.", edits: [edit(2, ["Belém Tower"])] })).toBeNull();
    expect(correctionFor({ message: "make day 2 lighter", days: lisbon }, { reply: "Day 2 is lighter.", tripLength: 4, edits: [edit(2, ["Belém Tower"])] })).toBeNull();
    // A traveller who can't add days: the new days are only ideas, and the trip still ends on Day 4.
    expect(correctionFor({ message, days: lisbon, canAddDays: false }, longer)).toBeNull();
  });

  it("asks again around a fixed plan the reply moved or took out", () => {
    const fixed = [day(1, ["A"]), { day_number: 2, activities: [act("B"), act("Wedding", "15:00", { locked: true })] } as unknown as ItineraryDay];
    const moved = { reply: "Here's Day 2, with the wedding later.", edits: [edit(2, ["B", "Wedding"])], lockedDays: [{ dayNumber: 2, names: ["Wedding"] }] };
    const c = correctionFor({ message: "move the wedding to the evening", days: fixed }, moved);
    expect(c).toContain("Day 2 has a fixed plan the traveller set: Wedding at 15:00.");
    expect(c).toContain("they can change it themselves in the plan");
    expect(correctionFor({ message: "move the wedding to the evening", days: fixed }, { ...moved, lockedDays: [] })).toBeNull();
  });

  // "Cluster the itinerary by areas" on Busan and Seoul left Busan's sights on Seoul's last day.
  describe("on a trip through two cities", () => {
    const at = (name: string, lat: number, lng: number) => act(name, "10:00", { coordinates: { lat, lng } });
    const cities = [
      { day_number: 1, city: "Busan", activities: [at("Haeundae Beach", 35.1587, 129.1604), at("Jagalchi Market", 35.0966, 129.0306)] },
      { day_number: 2, city: "Busan", activities: [at("Taejongdae", 35.0517, 129.0848)] },
      { day_number: 3, city: "Seoul", activities: [at("Gyeongbokgung Palace", 37.5796, 126.977), at("Bukchon Hanok Village", 37.5826, 126.9831)] },
      { day_number: 4, city: "Seoul", activities: [at("N Seoul Tower", 37.5512, 126.9882), at("Songdo Cable Car", 35.0758, 129.0166)] },
    ] as unknown as ItineraryDay[];
    const gamcheon = at("Gamcheon Culture Village", 35.0975, 129.0106);
    const onDay = (n: number, activities: DayEdit["activities"]): DayEdit => ({ day_number: n, summary: "", activities });

    it("asks again when a change puts another city's places on a day", () => {
      const c = correctionFor({ message: "make day 3 calmer", days: cities }, { reply: "Done.", edits: [onDay(3, [cities[2].activities[0], gamcheon])] });
      expect(c).toBe(
        "Day 3 is in Seoul, but your edits put places in Busan on it: Gamcheon Culture Village. Each city's places stay on that city's days: move them to days in Busan, each once, or swap them for places in Seoul. Keep every day in its city.",
      );
    });

    it("asks a regroup again for a day it leaves holding another city's places, unless it comes later", () => {
      const regrouped = { reply: "Clustered.", edits: [onDay(1, [...cities[0].activities].reverse()), onDay(2, cities[1].activities)] };
      const message = "cluster the itinerary by areas to explore instead of jumping around";
      expect(correctionFor({ message, days: cities }, regrouped)).toContain(
        "Day 4 is in Seoul, but it holds places in Busan: Songdo Cable Car. Regrouping keeps each city's places on that city's days: in \"edits\" now, return Day 4",
      );
      // A later part couldn't move them to Busan's days, so it is asked for now too…
      expect(correctionFor({ message, days: cities }, { ...regrouped, moreDays: [3, 4] })).toContain("in \"edits\" now, return Day 4");
      // …unless this reply put them there already.
      const movedFirst = { reply: "Clustered.", edits: [onDay(1, [...cities[0].activities, cities[3].activities[1]])], moreDays: [3, 4] };
      expect(correctionFor({ message, days: cities }, movedFirst)).toBeNull();
      // Any other change leaves that day to them.
      expect(correctionFor({ message: "make day 1 calmer", days: cities }, regrouped)).toBeNull();
      // Done in the reply, it's done.
      const fixed = { reply: "Clustered.", edits: [onDay(1, [...cities[0].activities, cities[3].activities[1]]), onDay(4, [cities[3].activities[0]])] };
      expect(correctionFor({ message, days: cities }, fixed)).toBeNull();
    });

    it("takes a place on a day still to come as moved, not copied", () => {
      const copied = { reply: "Done.", edits: [onDay(1, [...cities[0].activities, act("Taejongdae", "15:00")])] };
      expect(correctionFor({ message: "add taejongdae to day 1", days: cities }, copied)).toContain("Taejongdae is already on Day 2");
      expect(correctionFor({ message: "add taejongdae to day 1", days: cities }, { ...copied, moreDays: [2] })).toBeNull();
    });
  });

  it("sends a change made on another day than the one named back to that day", () => {
    const c = correctionFor({ message: "can we add the Oceanário on day 4", days }, { reply: "Added to day 5.", edits: [edit(5, ["Oceanário"])] });
    expect(c).toContain("Make the change on Day 4");
    expect(correctionFor({ message: "can we add the Oceanário on day 4", days }, { reply: "Done.", edits: [edit(4, ["D", "Oceanário"])] })).toBeNull();
  });

  it("keeps what a day had when the traveller only asked to add", () => {
    const c = correctionFor({ message: "add a salsa class on day 2", days }, { reply: "Here's day 2.", edits: [edit(2, ["Salsa class"])] });
    expect(c).toContain("They asked only to add. Keep B");
    // A whole day handed to a day trip is how one fits in.
    const full = [day(1, ["A1", "A2", "A3"]), day(2, ["B1", "B2", "B3"])];
    expect(correctionFor({ message: "add Hakone", days: full }, { reply: "Day 2 is Hakone.", edits: [edit(2, ["Hakone ropeway", "Lake Ashi", "Onsen"])] })).toBeNull();
    expect(correctionFor({ message: "replace B with a salsa class", days }, { reply: "Done.", edits: [edit(2, ["Salsa class"])] })).toBeNull();
  });

  it("keeps everything when they said not to remove anything, however much a day loses", () => {
    const full = [day(1, ["A1", "A2", "A3"]), day(2, ["B1", "B2", "B3"])];
    const swapped = { reply: "Dia 2 com os restaurantes.", edits: [edit(2, ["Madalosso", "Bar do Alemão", "Zefy Diner"])] };
    const told = { role: "user" as const, text: "não remova nada que já esteja planejado, somente adicione" };
    const c = correctionFor({ message: "izakaya tanuki, madalosso, bar do alemão", days: full, history: [told] }, swapped);
    expect(c).toContain("keep everything already planned");
    expect(c).toContain("B1 and B2 and B3");
    // In the same message, with a polite ask.
    expect(correctionFor({ message: "adicione estes restaurantes, não remova nada", days: full }, swapped)).toContain("keep everything");
    // Told nothing of the kind, a whole day given to what they add is how it fits.
    expect(correctionFor({ message: "add Madalosso, Bar do Alemão and Zefy Diner", days: full }, swapped)).toBeNull();
    // Asking now for something to go is a change of mind.
    expect(correctionFor({ message: "tire o B1 e coloque o Madalosso", days: full, history: [told] }, { ...swapped, edits: [edit(2, ["Madalosso", "B2", "B3"])] })).toBeNull();
  });

  // Live, 11-09: ten restaurants asked for, eight added, and a reply naming all ten.
  it("sends back a list of places that came back short, naming what's missing", () => {
    const plan = [day(1, ["A", "Zefy Diner"]), day(2, ["B"]), day(3, ["C"])];
    const told = { role: "user" as const, text: "quero adicionar alguns restaurantes da minha lista" };
    const message = "madalosso restaurante, zefy diner, bar do alemao, baraquias restaurante e lett's road.";
    const short = { reply: "Adicionei todos.", edits: [edit(2, ["B", "Madalosso"]), edit(3, ["C", "Bar do Alemão", "Lett's Road"])] };
    const c = correctionFor({ message, days: plan, history: [told] }, short);
    // Zefy Diner was already in the plan; the accent and "Restaurante" don't hide a place.
    expect(c).toBe(
      `These places from their list aren't in your edits: baraquias restaurante. Add each one once, on a day where it fits, keeping everything else, or say in "reply" which can't fit and why.`,
    );
    // The rest is still to come, on the days a later part brings.
    expect(correctionFor({ message, days: plan, history: [told] }, { ...short, moreDays: [4] })).toBeNull();
    // Not asked to add them: a list in a question is just a question.
    expect(correctionFor({ message: `${message} quais abrem de domingo?`, days: plan, history: [] }, short)).toBeNull();
    // A list of kinds, which no place's name repeats, isn't held to it.
    expect(correctionFor({ message: "add museums, parks, markets and viewpoints", days: plan }, { reply: "Done.", edits: [edit(2, ["B", "Museu Paranaense"])] })).toBeNull();
  });

  it("names the places a list still lacks after the change, whatever the reply says", () => {
    const base = { lockedDays: [], lengthRefused: false, locale: "pt", currentDays: 3, ownLead: true, edits: [edit(2, ["B", "Madalosso"])] };
    expect(composeReply({ ...base, reply: "Adicionei todos os restaurantes.", listMissing: ["baraquias restaurante", "senhor restaurante"] })).toBe(
      "Adicionei todos os restaurantes. (Não encontro estes nomes no seu plano: baraquias restaurante, senhor restaurante. Se faltar algum, escreva como no Google Maps e peça de novo.)",
    );
  });

  it("sends back edits that changed nothing", () => {
    const same = [{ ...days[0], summary: "", activities: days[0].activities }] as unknown as DayEdit[];
    expect(correctionFor({ message: "make day 1 vegetarian", days }, { reply: "Updated!", edits: same })).toContain("left every day as it was");
  });

  it("catches an activity added on one day that another day already has", () => {
    const saved = [day(3, ["Kinkaku-ji"]), day(4, ["Fushimi Inari-taisha Shrine", "Nishiki Market"])];
    const edits = keepSavedActivities(saved, [edit(3, ["Fushimi Inari-taisha Shrine", "Kinkaku-ji"])]);
    expect(correctionFor({ message: "move fushimi inari to day 3 morning", days: saved }, { reply: "Done.", edits })).toContain(
      "is already on Day 4"
    );
  });

  it("lets an activity recur that the plan already repeats", () => {
    const saved = [day(1, ["Breakfast at the hotel", "A"]), day(2, ["Breakfast at the hotel", "B"]), day(3, ["C"])];
    const edits = [edit(3, ["Breakfast at the hotel", "C"])];
    expect(correctionFor({ message: "add breakfast to day 3", days: saved }, { reply: "Done.", edits })).toBeNull();
  });

  it("adds the check-in for a hotel they name, not for a question about its area", () => {
    const noted = { reply: "Noted!", edits: [] };
    expect(correctionFor({ message: "our hotel is Hotel Arts Barcelona for the whole stay", days }, noted)).toContain(
      '"Check in at <place>"'
    );
    expect(correctionFor({ message: "our hotel is near Shibuya station, where should we eat?", days }, noted)).toBeNull();
    expect(correctionFor({ message: "our hotel is near the Duomo", days }, noted)).toBeNull();
  });

  it("refuses a longer trip nobody asked for, but not one they did", () => {
    const longer = { reply: "Added Óbidos as day 6.", edits: [edit(6, ["Óbidos"])], tripLength: 6 };
    expect(correctionFor({ message: "include Cascais and Óbidos", days }, longer)).toContain("Keep the trip at 5 days");
    // A stop asked for on a day of the trip, with a day added on top.
    const plusDay = { reply: "Added gelato on day 5, and Óbidos as day 6.", edits: [edit(5, ["E", "Gelato"]), edit(6, ["Óbidos"])], tripLength: 6 };
    expect(correctionFor({ message: "add a gelato stop on day 5", days }, plusDay)).toContain("Keep the trip at 5 days");
    expect(correctionFor({ message: "aggiungi un aperitivo l'ultimo giorno", days }, longer)).toContain("Keep the trip at 5 days");
    expect(correctionFor({ message: "add one more day for Óbidos", days }, longer)).toBeNull();
    // A day the trip doesn't have yet.
    expect(correctionFor({ message: "add day 6 in Óbidos", days }, longer)).toBeNull();
    expect(
      correctionFor(
        { message: "yes", days, history: [{ role: "assistant", text: "Want me to add 1 more day for Óbidos?" }] },
        longer
      )
    ).toBeNull();
  });

  // "I am arriving at 6pm on the 28th" on a trip from the 29th: the reply made a
  // new Day 1 of the arrival, over the 29th's plan, and the new last day never came.
  it("refuses a longer trip nobody asked for whose new days didn't come back", () => {
    const arrival = { reply: "Here is an updated Day 1 for your arrival.", edits: [edit(1, ["Airport", "Dinner"])], lengthRefused: true, wantsMore: true };
    const told = correctionFor({ message: "I am arriving at 6pm on the 28th", days }, arrival);
    expect(told).toContain("Keep the trip at 5 days");
    expect(told).toContain("If they arrive before Day 1's date, change no day for it, and in \"reply\" tell them they can change the trip's dates to start that day");
    // Asked for, it's the longer trip's own rule.
    expect(correctionFor({ message: "add a day at the start, we arrive on the 28th", days }, arrival)).not.toContain("Keep the trip at");
    // A shorter trip refused for its fixed plans isn't a longer one.
    expect(correctionFor({ message: "I am arriving at 6pm on the 28th", days }, { ...arrival, wantsMore: false })).toBeNull();
  });

  it("asks for the change a reply hands over with no edits", () => {
    const empty = (reply: string) => correctionFor({ message: "togliamo il ristorante alla sera", days }, { reply, edits: [] });
    expect(empty("Ecco la proposta per rimuovere Restaurace Mlejnice dal Giorno 2.")).toContain('"edits" is empty');
    expect(empty("Ok, I'll propose adding a Beer Spa on Day 2.")).toContain('"edits" is empty');
    // Said to be made already, with nothing sent: "I've added…" and an empty "edits".
    expect(empty("I've added a ryokan stay for the night of the 23rd.")).toContain('"edits" is empty');
    expect(empty("Ho aggiunto il ryokan alla sera del 23.")).toContain('"edits" is empty');
    // A currency request is answered by the page, not by edits.
    expect(correctionFor({ message: "show prices in dollars", days }, { reply: "I've updated the prices to USD.", edits: [] })).toBeNull();
    // With the change attached, the words are true.
    expect(correctionFor({ message: "add a beer spa on day 2", days }, { reply: "Here's the proposal.", edits: [edit(2, ["B", "Beer spa"])] })).toBeNull();
  });

  // "19 at 17th" on a trip from the 16th to the 19th, put at 17:00 on the 19th.
  it("holds a time told with its date to the day of that date", () => {
    const trip = days.map((d, i) => ({ ...d, date: `2027-05-${16 + i}` })) as typeof days;
    const asked = { message: "opera at 20 on 16th and 19 at 17th", days: trip };
    const wrong = correctionWithRule(asked, { reply: "Both operas are in.", edits: [edit(1, ["A", "Opera"]), edit(4, ["D", "Opera"])] });
    expect(wrong?.rule).toBe("dated_time");
    expect(wrong?.text).toContain('"19 at 17th" is on Day 2');
    expect(wrong?.text).toContain('"20 on 16th" is 20:00 on Day 1, "19 at 17th" is 19:00 on Day 2');
    expect(correctionWithRule(asked, { reply: "Both operas are in.", edits: [edit(1, ["A", "Opera"]), edit(2, ["B", "Opera"])] })).toBeNull();
    // An answer that changes no day is another rule's to judge.
    expect(correctionWithRule(asked, { reply: "Which opera is it?", edits: [] })).toBeNull();
  });

  it("asks for the change when a reply says days were left free with no edits", () => {
    const told = { message: "the last two days are already full for us", days };
    expect(correctionWithRule(told, { reply: "He dejado los dos últimos días libres para que descanséis.", edits: [] })?.rule).toBe("claimed_change");
    expect(correctionWithRule(told, { reply: "Ho lasciato liberi gli ultimi due giorni.", edits: [] })?.rule).toBe("claimed_change");
    // With the days emptied in "edits", the words are true.
    expect(correctionWithRule(told, { reply: "He dejado los dos últimos días libres.", edits: [edit(4, []), edit(5, [])] })).toBeNull();
  });

  it("asks for the change when a reply only promises how the days will be", () => {
    const asked = { message: "fit in as many sights as you can, even if the days are full", days };
    const promise = "Got it! I'll make sure every sight stays in your days.";
    expect(correctionWithRule(asked, { reply: promise, edits: [] })?.rule).toBe("proposal_without_edits");
    expect(correctionWithRule(asked, { reply: promise, edits: [edit(2, ["B", "City walls"])] })).toBeNull();
  });

  // The saved trip's page: a yes got "…your plan is all set and ready to save!" with no change. On that page "ready
  // to save" can only hand a change over; in the planner a new plan is.
  it("on the saved trip's page, asks for the change a reply says is ready to save", () => {
    const ready = { reply: "I can't create PDF files. Your Lisbon and public transport plan is all set and ready to save!", edits: [] };
    const asked = { message: "Please update it, and send me a PDF too", days };
    expect(correctionWithRule({ ...asked, ownLead: true }, ready)?.rule).toBe("proposal_without_edits");
    expect(correctionFor({ ...asked, ownLead: true }, { reply: "Los cambios están listos para aplicar.", edits: [] })).toContain('"edits" is empty');
    // The planner: a new plan is ready to save.
    expect(correctionWithRule(asked, { reply: "Your trip is ready to save: tap Save trip to keep it.", edits: [] })).toBeNull();
    // With the change attached, it is.
    expect(correctionWithRule({ ...asked, ownLead: true }, { ...ready, edits: [edit(2, ["B", "Train to Munich"])] })).toBeNull();
  });

  it("on the saved trip's page, says nothing was changed when the reply still hands nothing over", () => {
    const base = { edits: [], lockedDays: [], locale: "en", destination: "Lisbon", currentDays: 3 };
    const reply = "Your Lisbon and public transport plan is all set and ready to save!";
    expect(composeReply({ ...base, reply, ownLead: true } as never)).not.toContain("ready to save");
    expect(composeReply({ ...base, reply: "Your trip is ready to save: tap Save trip to keep it." } as never)).toContain("ready to save");
  });

  it("makes the change a short yes agrees to, and only when one was offered", () => {
    const after = (text: string) => [{ role: "assistant" as const, text }];
    const offered = after("Certo, posso rimuovere la cena al Restaurace Mlejnice dal Giorno 2.");
    expect(correctionFor({ message: "ok", days, history: offered }, { reply: "Perfetto!", edits: [] })).toContain("said yes");
    expect(correctionFor({ message: "sì", days, history: after("Vuoi che aggiunga una gita in battello?") }, { reply: "Ok!", edits: [] })).toContain(
      "said yes"
    );
    // Nothing offered: asking what to change is the right answer.
    expect(
      correctionFor({ message: "ok", days, history: after("Day 2 has a market and a museum.") }, { reply: "What would you like to change?", edits: [] })
    ).toBeNull();
    expect(correctionFor({ message: "ok", days, history: offered }, { reply: "Done.", edits: [edit(2, ["B"])] })).toBeNull();
  });

  // A 14:00 flight home leaves no lunch at 12:30 or shopping after it.
  it("sends back a day that doesn't fit when they arrive or leave", () => {
    const lastDay: DayEdit = {
      day_number: 5,
      summary: "",
      activities: [act("Breakfast at Gallery Drip", "08:30", { duration_minutes: 60 }), act("Lunch at Baan Khanitha", "12:30", { duration_minutes: 60 })],
    };
    const leaving = [{ day: 5, leaves: "14:00", by: "flight" }];
    expect(correctionFor({ message: "make the last day relaxed", days }, { reply: "Done.", edits: [lastDay], travelTimes: leaving })).toBe(
      `Day 5: they leave at 14:00, so everything must end by 11:00. Lunch at Baan Khanitha (12:30) doesn't fit. Move what matters to a day with room, or leave it out, and say so in "reply".`,
    );
    const firstDay: DayEdit = {
      day_number: 1,
      summary: "",
      activities: [act("Lunch at O Afonso", "13:00", { duration_minutes: 60 }), act("Dinner at Traça", "20:00", { duration_minutes: 90 })],
    };
    expect(
      correctionFor({ message: "Y las comidas que faltan, organizarlas", days }, { reply: "Hecho.", edits: [firstDay], travelTimes: [{ day: 1, arrives: "23:00" }] }),
    ).toContain("Day 1: they arrive at 23:00, too late for anything but getting to where they stay. Lunch at O Afonso (13:00), Dinner at Traça (20:00) don't fit.");
    // Times on days the reply doesn't change are not its to fix.
    expect(correctionFor({ message: "make the last day relaxed", days }, { reply: "Done.", edits: [firstDay], travelTimes: leaving })).toBeNull();
  });

  it("fits the whole plan to a time the message gives, not only the days the reply changes", () => {
    const saved = [day(1, ["Lunch at O Afonso", "Dinner at Traça"]), day(2, ["B"])];
    const second = edit(2, ["B", "C"]);
    const landing = [{ day: 1, arrives: "23:00" }];
    expect(
      correctionFor({ message: "El primer día llegamos tarde sobre las 23 horas", days: saved }, { reply: "Hecho.", edits: [second], travelTimes: landing }),
    ).toContain("Day 1: they arrive at 23:00, too late for anything but getting to where they stay. Lunch at O Afonso (9:00), Dinner at Traça (11:00) don't fit.");
    expect(correctionFor({ message: "add a market to day 2", days: saved }, { reply: "Done.", edits: [second], travelTimes: landing })).toBeNull();
  });

  it("asks again for an answer that was announced and not given", () => {
    const c = correctionFor({ message: "give hotels", days }, { reply: "I'll suggest a few areas and specific hotels that align well with your itinerary.", edits: [] });
    expect(c).toBeNull();
    expect(correctionFor({ message: "total?", days }, { reply: "Ecco il calcolo completo del costo totale stimato per il tuo viaggio.", edits: [] })).toContain("announced an answer");
  });
});

describe("travel times", () => {
  const planned = (n: number, items: [string, string, number, Record<string, unknown>?][]): DayEdit => ({
    day_number: n,
    summary: "",
    activities: items.map(([name, start, minutes, extra]) => act(name, start, { duration_minutes: minutes, ...extra })),
  });

  it("reads the model's times, keeping days of the trip that have one", () => {
    const raw = [{ day: 5, leaves: "2 PM", by: "Flight" }, { day: 9, arrives: "10:00" }, { day: 1 }, "junk"];
    expect(readTravelTimes(raw, 5)).toEqual([{ day: 5, arrives: undefined, leaves: "14:00", by: "flight" }]);
    expect(readTravelTimes(undefined, 5)).toEqual([]);
  });

  it("finds what a departure day plans after they set off, but not the trip to the airport", () => {
    const lastDay = planned(5, [
      ["Breakfast at Gallery Drip", "08:30", 60],
      ["Bangkok Art and Culture Centre", "09:30", 90],
      ["Transfer to Suvarnabhumi", "11:00", 60, { type: "transport" }],
      ["Lunch at Baan Khanitha", "12:30", 60],
    ]);
    expect(outsideTravelTimes([lastDay], [{ day: 5, leaves: "14:00", by: "flight" }])).toEqual([
      { day: 5, arrives: undefined, leaves: "14:00", from: null, until: "11:00", names: ["Lunch at Baan Khanitha (12:30)"] },
    ]);
  });

  it("leaves a day that lands late to the arrival itself", () => {
    const firstDay = planned(1, [
      ["Arrival in Porto and transfer to the apartment", "23:00", 60],
      ["Lunch at O Afonso", "13:00", 60],
      ["Dinner at Traça", "20:00", 90],
    ]);
    const [out] = outsideTravelTimes([firstDay], [{ day: 1, arrives: "23:00" }]);
    expect(out.names).toEqual(["Lunch at O Afonso (13:00)", "Dinner at Traça (20:00)"]);
  });

  // A day trip with its real bus times: the sight beside the stop just after the bus came in, and dinner before
  // the bus back, were sent back as clashes, and the second try could do no better.
  it("gives a bus or a train the minutes a stop needs, not an airport's", () => {
    const dayTrip = planned(3, [["Sintra National Palace", "10:15", 90], ["Dinner at Tascantiga", "16:30", 90]]);
    expect(outsideTravelTimes([dayTrip], [{ day: 3, arrives: "10:05", leaves: "18:40", by: "train" }])).toEqual([]);
    expect(outsideTravelTimes([dayTrip], [{ day: 3, arrives: "10:05", leaves: "18:40", by: "bus" }])).toEqual([]);
    expect(outsideTravelTimes([dayTrip], [{ day: 3, arrives: "10:05", leaves: "18:40", by: "boat" }])).toEqual([]);
    // What starts before the train is in, or runs into the train back, still doesn't fit.
    const clash = planned(3, [["Breakfast at Piriquita", "09:30", 60], ["Quinta da Regaleira", "17:00", 120]]);
    expect(outsideTravelTimes([clash], [{ day: 3, arrives: "10:05", leaves: "18:40", by: "train" }])).toEqual([
      { day: 3, arrives: "10:05", leaves: "18:40", from: "10:25", until: "18:10", names: ["Breakfast at Piriquita (09:30)", "Quinta da Regaleira (17:00)"] },
    ]);
  });

  // "The bus leaves at 08:10 and arrives at 11:50": a day that leaves one place for another had no hour left that
  // fit (plans after 12:35 and before 07:10), so every stop was sent back.
  it("on a day that goes from one place to another, sends back only what it plans during the ride", () => {
    const moving = planned(4, [
      ["Breakfast at the hotel", "07:00", 30],
      ["Coffee at Majestic Café", "08:00", 30],
      ["University of Coimbra", "12:30", 90],
      ["Dinner at Zé Manel dos Ossos", "19:00", 90],
    ]);
    const ride = [{ day: 4, leaves: "08:10", arrives: "11:50", by: "bus" }];
    expect(outsideTravelTimes([moving], ride)).toEqual([
      { day: 4, arrives: "11:50", leaves: "08:10", from: "12:10", until: "07:40", journey: true, names: ["Coffee at Majestic Café (08:00)"] },
    ]);
    expect(correctionFor({ message: "plan day 4 around the bus", days: [1, 2, 3, 4, 5].map((n) => day(n, [`Sight ${n}`])) }, { reply: "Done.", edits: [moving], travelTimes: ride })).toBe(
      `Day 4: they leave at 08:10 and arrive at 11:50, so plan nothing between 07:40 and 12:10. Coffee at Majestic Café (08:00) doesn't fit. Move what matters to a day with room, or leave it out, and say so in "reply".`,
    );
    expect(travelTimesNote("en", { day: 4, arrives: "11:50", leaves: "08:10", from: "12:10", until: "07:40", journey: true, names: ["Coffee at Majestic Café (08:00)"] })).toBe(
      "(Check Day 4: you travel from 08:10 to 11:50, so plans should end by 07:40 or start after 12:10, and the day still has: Coffee at Majestic Café (08:00).)",
    );
    // A day that arrives in the morning and leaves in the evening keeps its plans between the two.
    const away = planned(4, [["University of Coimbra", "12:30", 90]]);
    expect(outsideTravelTimes([away], [{ day: 4, arrives: "11:50", leaves: "18:00", by: "bus" }])).toEqual([]);
  });

  it("gives a train less time than a flight, and leaves days without a time alone", () => {
    const stroll = planned(2, [["Stroll in Ribeira", "16:00", 60]]);
    expect(outsideTravelTimes([stroll], [{ day: 2, arrives: "15:00", by: "train" }])).toEqual([]);
    expect(outsideTravelTimes([stroll], [{ day: 2, arrives: "15:00" }])).toHaveLength(1);
    expect(outsideTravelTimes([stroll], [{ day: 3, leaves: "09:00" }])).toEqual([]);
  });
});

describe("buildPrompt", () => {
  const prompt = buildPrompt({ message: "we have a car", destination: "Lisbon", tripTitle: "Lisbon", days: [day(1, ["A"])], locale: "en" });

  // "Make day 3 trip to X" on a trip through several places came back as a new route with X as a stop.
  it("tells a day trip on a trip through several places from a new route", () => {
    const route = buildPrompt({
      message: "make day 2 a trip to Sintra",
      destination: "Lisbon & Porto",
      tripTitle: "Portugal",
      days: [{ ...day(1, ["A"]), city: "Lisbon" }, { ...day(2, ["B"]), city: "Lisbon" }, { ...day(3, ["C"]), city: "Porto" }] as ItineraryDay[],
      locale: "en",
      canPlanRoute: true,
    });
    expect(route).toContain(`A trip to a place nearby on one day ("make day 3 a trip to X", "trip to X on day 3") is a day trip and back, not a new stop: edit that day for it.`);
  });

  // "Put Pisa as a stop on day 2" on Florence and Bologna: a stop on the way belongs to that day, though the rule
  // for trips through several places sends a place of another city back to its own days.
  it("keeps a stop asked for on one day, or on the way, on that day", () => {
    const stopOnTheWay = buildPrompt({
      message: "put Pisa as a stop on day 2",
      destination: "Florence & Bologna",
      tripTitle: "Italy",
      days: [{ ...day(1, ["A"]), city: "Florence" }, { ...day(2, ["B"]), city: "Bologna" }] as ItineraryDay[],
      locale: "en",
      canPlanRoute: true,
    });
    expect(stopOnTheWay).toContain(`A place asked for as a stop on one day, or on the way between two of the trip's cities ("put X as a stop on day 2", "stop in X on the way to Y", "day 2: X, then Y"), is not a new route either: add it to that day and keep the day's city.`);
    expect(stopOnTheWay).toContain("A stop they ask for on the way to a day's city is the exception: it stays on that day, before they arrive.");
  });

  // "walk instead of driving" rewrote days for a change no edit can make: the page picks walking or a ride by
  // distance (lib/utils/travel-estimation.ts). And "we don't have a car" got "I'll keep your itinerary reliant on
  // trains…", a promise with nothing changed.
  it("answers how they get between stops instead of writing days for it, or promising to keep it", () => {
    expect(prompt).toContain(
      'How they get from one stop to the next (walking instead of driving, a bus, a tram, a car) is not in the plan, which holds only the stops: no edit can change it, so asking for it, or telling you how they get around ("we don\'t have a car", "trains and buses only"), is a QUESTION, never a change, even with "instead". Answer it, and never say you\'ll keep, remember or note it. Write no day for it: no walking stop, no new times.',
    );
    expect(prompt).toContain("The page shows walking between stops under about 1 km apart and a ride for longer hops");
    expect(prompt).toContain("offer to move stops closer together so more of each day is on foot");
  });

  // The trip page draws a longer hop by public transport on a day in a transit city (lib/trip/transit-cities.ts):
  // asked for "local transport, no private transfer", the reply can say what the page already shows.
  it("tells the model which cities' legs the trip page shows by public transport, and keeps the planner's words", () => {
    const route = [
      { ...day(1, ["A"]), city: "Zurich" },
      { ...day(2, ["B"]), city: "Hallstatt" },
      { ...day(3, ["C"]), city: "Munich" },
    ] as ItineraryDay[];
    const toggle =
      ' Asked to get around another way, name the page\'s "Getting around" switch above the days: "Public transport" or "Car", for the whole trip; only the trip\'s owner can change it (you can\'t).';
    expect(legsLine({ days: route, destination: "Zurich, Hallstatt & Munich", ownLead: true })).toBe(
      `The page shows walking between stops under about 1 km apart; a longer hop, up to about 15 km, shows by public transport in Zurich, Munich, and as a drive elsewhere and for longer hops, whatever they do on the day.${toggle}`,
    );
    const planner = "The page shows walking between stops under about 1 km apart and a ride for longer hops, whatever they do on the day.";
    // The planner's screen still draws a ride, and has no switch.
    expect(legsLine({ days: route, destination: "Zurich, Hallstatt & Munich" })).toBe(planner);
    expect(legsLine({ days: route, destination: "Zurich, Hallstatt & Munich", facts: { gettingAround: "car" } })).toBe(planner);
    // Nowhere a visitor gets around by public transport: the trip page draws drives.
    expect(legsLine({ days: [day(1, ["A"])], destination: "Ubud, Indonesia", ownLead: true })).toBe(
      `The page shows walking between stops under about 1 km apart and a drive for longer hops, whatever they do on the day.${toggle}`,
    );
    const onTripPage = buildPrompt({ message: "no private transfer, plan by local transport", destination: "Paris, France", tripTitle: "Paris", days: [day(1, ["A"]), day(2, ["B"])], locale: "en", ownLead: true });
    expect(onTripPage).toContain("shows by public transport in Paris, and as a drive elsewhere");
    expect(onTripPage).toContain(toggle);
  });

  // The owner's "Getting around" switch on the trip page draws every day's longer hops one way.
  it("tells the model the way the owner's switch is set, and the other way it offers", () => {
    const paris = [day(1, ["A"]), day(2, ["B"])];
    expect(legsLine({ days: paris, destination: "Paris, France", ownLead: true, facts: { gettingAround: "car" } })).toBe(
      'The page shows walking between stops under about 1 km apart and a drive for longer hops, whatever they do on the day, because the page\'s "Getting around" switch above the days is set to "Car". Asked to get around another way, name that switch: "Public transport" shows hops up to about 15 km by public transport, for the whole trip; only the trip\'s owner can change it (you can\'t).',
    );
    expect(legsLine({ days: [day(1, ["A"])], destination: "Ubud, Indonesia", ownLead: true, facts: { gettingAround: "transit" } })).toBe(
      'The page shows walking between stops under about 1 km apart; a longer hop, up to about 15 km, shows by public transport, and a longer one as a drive, whatever they do on the day, because the page\'s "Getting around" switch above the days is set to "Public transport". Asked to get around another way, name that switch: "Car" shows every longer hop as a drive, for the whole trip; only the trip\'s owner can change it (you can\'t).',
    );
    const withCar = buildPrompt({ message: "can we use the metro instead?", destination: "Paris, France", tripTitle: "Paris", days: paris, locale: "en", ownLead: true, facts: { gettingAround: "car" } });
    expect(withCar).toContain('is set to "Car"');
    expect(withCar).not.toContain("shows by public transport in Paris");
  });

  it("names the switch in the trip's language, and in English for a language the page doesn't have", () => {
    const paris = [day(1, ["A"])];
    expect(legsLine({ days: paris, destination: "Parigi, Francia", ownLead: true, locale: "it", facts: { gettingAround: "car" } })).toContain(
      'because the page\'s "Come ti sposti" switch above the days is set to "Auto". Asked to get around another way, name that switch: "Mezzi pubblici" shows',
    );
    expect(legsLine({ days: paris, destination: "Paris, France", ownLead: true, locale: "de" })).toContain('"Getting around" switch above the days: "Public transport" or "Car"');
  });

  it("keeps the switch's words as the page's own, in every language", () => {
    for (const [locale, page] of Object.entries({ en: enTrips, es: esTrips, it: itTrips, pt: ptTrips })) {
      const { label, transit, car } = page.detail.gettingAround;
      expect(GETTING_AROUND_WORDS[locale]).toEqual({ label, transit, car });
    }
  });

  it("asks the model to read what the traveller means before acting", () => {
    expect(prompt).toContain("A statement about their trip asks you to fit the plan to it");
    expect(prompt).toContain('A short "yes", "ok", "do it" or "continue" answers your previous message');
    expect(prompt).toContain("do every one");
    expect(prompt).toContain("make it instead of asking for permission");
  });

  it("holds a limit on distance across the whole plan, on the first answer", () => {
    expect(prompt).toContain("holds for the whole plan, not just the stop it mentions");
    expect(prompt).toContain("Check every stop it touches on your first answer");
  });

  it("moves what a change leaves without room instead of dropping it", () => {
    expect(prompt).toContain("move that activity to another day with room rather than dropping it, and say where it went");
  });

  // "Are you still limiting me to 4 activities a day?": a day capped at five
  // swapped a dinner for the restaurant asked for, and a list of ten got five.
  it("lets a day grow when they add to it, and adds every place of a list", () => {
    expect(prompt).not.toContain("Each edited day: 3-5 activities");
    expect(prompt).toContain("A day you add to keeps every activity it had, so it may end up with more than 5");
    expect(prompt).toContain("A list of places to add");
    expect(prompt).toContain("add every one, each once, on the day and at the time it fits best");
    expect(prompt).toContain("If one can't fit anywhere, say which in \"reply\"");
  });

  it("changes nothing for a message that only says what is coming", () => {
    expect(prompt).toContain("only says what's coming");
    expect(prompt).toContain("say you're ready, repeat the rule in a few words, and return \"edits\": []");
  });

  it("keeps the trip's length and the saved activities' names", () => {
    expect(prompt).toContain("Keep the number of days unless the traveller asks for more or fewer");
    expect(prompt).toContain("never translate or rename activities");
  });

  it("says who the trip is for, as it was planned, before the days", () => {
    const family = buildPrompt({
      message: "add something fun for tonight",
      destination: "Lisbon",
      tripTitle: "Lisbon",
      days: [day(1, ["A"])],
      locale: "en",
      facts: { tripIntent: "family", childrenAges: ["under3"], dietary: ["vegetarian"] },
    });
    const lines = tripFactsLines({ tripIntent: "family", childrenAges: ["under3"], dietary: ["vegetarian"] });
    expect(family).toContain(lines);
    expect(family.indexOf(lines)).toBeLessThan(family.indexOf("Itinerary:"));
    expect(family).toContain("Don't plan bars or late nights as stops.");
    // A trip it knows nothing about reads as before.
    expect(prompt).not.toContain("Who the trip is for");
    expect(buildPrompt({ message: "hi", destination: "Lisbon", tripTitle: "Lisbon", days: [day(1, ["A"])], locale: "en", facts: {} })).toBe(
      buildPrompt({ message: "hi", destination: "Lisbon", tripTitle: "Lisbon", days: [day(1, ["A"])], locale: "en" }),
    );
  });

  it("gives the trip's length from its dates, and each day its date", () => {
    const algarve = buildPrompt({ message: "count, it's 8", destination: "Algarve", tripTitle: "Algarve", days: ALGARVE, startDate: "2026-11-28", endDate: "2026-12-06", locale: "en" });
    expect(algarve).toContain("The trip is Sat, 28 Nov 2026 to Sun, 6 Dec 2026: 9 days and 8 nights, Day 1 to Day 9.");
    expect(algarve).toContain("Day 1 (Sat, 28 Nov 2026): Algarve 1");
    expect(algarve).toContain("Day 9 (Sun, 6 Dec 2026): Algarve 9");
    expect(algarve).toContain("Never agree to another count, however sure they are");
    expect(algarve).toContain("Insisting on a count isn't asking to change it");
    expect(buildPrompt({ message: "count, it's 8", destination: "Algarve", tripTitle: "Algarve", days: ALGARVE, locale: "en" })).toContain(
      "The trip is Sat, 28 Nov 2026 to Sun, 6 Dec 2026: 9 days and 8 nights",
    );
    // Days without dates count from the start; with no dates at all, the count alone.
    const undated = ALGARVE.slice(0, 2).map((d) => ({ ...d, date: "" }));
    expect(buildPrompt({ message: "hi", destination: "Algarve", tripTitle: "Algarve", days: undated, startDate: "2026-11-28", locale: "en" })).toContain("Day 2 (Sun, 29 Nov 2026): Algarve 2");
    expect(buildPrompt({ message: "hi", destination: "Algarve", tripTitle: "Algarve", days: undated.slice(0, 1), locale: "en" })).toContain("The trip is 1 day and 0 nights, Day 1 to Day 1.");
  });

  it("keeps each city's places on its days, and each day in its city", () => {
    const twoCities = buildPrompt({
      message: "cluster by areas",
      destination: "Busan & Seoul",
      tripTitle: "Korea",
      days: [{ ...day(1, ["A"]), city: "Busan" }, { ...day(2, ["B"]), city: "Seoul" }] as ItineraryDay[],
      locale: "en",
    });
    expect(twoCities).toContain("Day 1 [Busan]: A");
    expect(twoCities).toContain("Every change, regrouping or reordering keeps each city's places on that city's days; a place on a day of another city goes back to a day of its own city.");
    expect(twoCities).toContain("A day changes city only when they ask to change where they stay.");
  });

  it("shows a fixed plan with its time, to plan the rest of its day around", () => {
    const fixed = { day_number: 1, activities: [act("Old town walk"), act("Flight to Porto", "17:30", { locked: true })] } as unknown as ItineraryDay;
    const withFixed = buildPrompt({ message: "add lunch", destination: "Lisbon", tripTitle: "Lisbon", days: [fixed], locale: "en" });
    expect(withFixed).toContain("Day 1: Old town walk, Flight to Porto [fixed plan, 17:30]");
    expect(withFixed).toContain("An activity marked [fixed plan] is the traveller's own booking");
    expect(withFixed).toContain("You can't move, change or remove one: if they ask to, say they can change it themselves in the plan");
  });

  it("knows a change asked for again after Undo isn't in the plan", () => {
    const again = buildPrompt({
      message: "mi esposa es vegetariana",
      destination: "Medellín",
      tripTitle: "Medellín",
      days: [day(1, ["A"])],
      locale: "en",
      history: [
        { role: "user", text: "mi esposa es vegetariana" },
        { role: "assistant", text: "¡Entendido! He ajustado el plan." },
      ],
    });
    expect(again).toContain("isn't in it was only offered, skipped or undone: if they ask for it, make it");
  });

  it("knows which part of the plan is a change still waiting to be saved, and how to undo it", () => {
    expect(prompt).not.toContain("Not saved yet");
    const waiting = buildPrompt({
      message: "add the others too",
      destination: "Curitiba",
      tripTitle: "Curitiba",
      days: [day(1, ["A", "Madalosso"])],
      locale: "pt",
      unsaved: ["Day 1: adds Madalosso"],
    });
    expect(waiting).toContain("Not saved yet: your last reply prepared this change, the traveller hasn't saved it, and the itinerary above already includes it. Saving your reply saves it too.\n- Day 1: adds Madalosso\n");
    expect(waiting).toContain("If they turn it down, undo it in your edits: take out what it added and put back what it took out.");
  });

  it("suggests hotels instead of asking for their names", () => {
    expect(prompt).toContain("Asked where to stay or for hotels: suggest 2-3 concrete areas or well-known hotels");
  });
});

describe("the rule a correction names", () => {
  const days = [day(2, ["Space Needle", "Lunch at Ivar's"]), day(3, ["Lunch at Farm 12", "Pike Place Market", "Dinner at WildFin American Grill"])];
  const told = { message: "I dont like the food at farm 12, I need places with more gluten free options", days };
  const wrong = { reply: "I've swapped WildFin for Duke's Seafood.", edits: [edit(3, ["Lunch at Farm 12", "Pike Place Market", "Dinner at Duke's Seafood"])] };

  it("is given with the words it sends, which correctionFor still returns alone", () => {
    const named = correctionWithRule(told, wrong);
    expect(named?.rule).toBe("disliked_place");
    expect(named?.text).toBe(correctionFor(told, wrong));
  });

  it("is null when the reply broke no rule", () => {
    expect(correctionWithRule({ message: "what time does the Space Needle open?", days }, { reply: "At 10:00.", edits: [] })).toBeNull();
  });

  it("names what the first answer took out, when the rule is about keeping it", () => {
    expect(correctionWithRule(told, wrong)?.takenOut).toEqual(["Dinner at WildFin American Grill"]);
    const full = [day(1, ["A1", "A2"]), day(2, ["B1", "B2"])];
    const swapped = { reply: "Day 2 is the restaurants.", edits: [edit(2, ["Madalosso", "Bar do Alemão"])] };
    expect(correctionWithRule({ message: "add these restaurants, don't remove anything", days: full }, swapped)).toMatchObject({
      rule: "kept_everything",
      takenOut: ["B1", "B2"],
    });
    expect(correctionWithRule({ message: "add a gelato stop on day 2", days: full }, { reply: "Done.", edits: [edit(2, ["B1", "Gelato"])] })).toMatchObject({
      rule: "only_add",
      takenOut: ["B2"],
    });
    // A rule about something else names nothing.
    expect(correctionWithRule({ message: "add a gelato stop on day 1", days: full }, { reply: "Done.", edits: [edit(2, ["B1", "B2", "Gelato"])] })?.takenOut).toBeUndefined();
  });
});

describe("a place they don't like", () => {
  // "I dont like the food at farm 12, I need places with more gluten free
  // options" came back with WildFin swapped for Duke's, and Farm 12 still there.
  const days = [day(2, ["Space Needle", "Lunch at Ivar's"]), day(3, ["Lunch at Farm 12", "Pike Place Market", "Dinner at WildFin American Grill"])];
  const told = { message: "I dont like the food at farm 12, I need places with more gluten free options", days };

  it("is the one to change: another taken out in its place is sent back", () => {
    const wrong = correctionFor(told, { reply: "I've swapped WildFin for Duke's Seafood.", edits: [edit(3, ["Lunch at Farm 12", "Pike Place Market", "Dinner at Duke's Seafood"])] });
    expect(wrong).toContain("Lunch at Farm 12");
    expect(wrong).toContain("keep Dinner at WildFin American Grill");
  });

  it("is let through when it is the one changed", () => {
    const right = correctionFor(told, { reply: "Farm 12 is now Capitol Cider.", edits: [edit(3, ["Lunch at Capitol Cider", "Pike Place Market", "Dinner at WildFin American Grill"])] });
    expect(right ?? "").not.toContain("They asked about");
    // Changed along with another: the place they named went, so this check is done.
    const both = correctionFor(told, { reply: "Done.", edits: [edit(3, ["Lunch at Capitol Cider", "Pike Place Market", "Dinner at Duke's Seafood"])] });
    expect(both ?? "").not.toContain("They asked about");
  });

  it("is heard in each language, and only when it is a place of the plan", () => {
    const wrongEdit = { reply: "Fatto.", edits: [edit(3, ["Lunch at Farm 12", "Pike Place Market", "Dinner at Duke's Seafood"])] };
    for (const message of ["no me gusta la comida de Farm 12", "non mi piace Farm 12", "não gosto do Farm 12", "I don't really like Farm 12"])
      expect(correctionFor({ message, days }, wrongEdit), message).toContain("They asked about Lunch at Farm 12");
    // Nothing of the plan named, or no dislike said: left to the other checks.
    expect(correctionFor({ message: "I don't like seafood", days }, wrongEdit) ?? "").not.toContain("They asked about");
    expect(correctionFor({ message: "Farm 12 looks great, is it open on Mondays?", days }, wrongEdit) ?? "").not.toContain("They asked about");
  });
});
