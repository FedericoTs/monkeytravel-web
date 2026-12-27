/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  announcedButMissing,
  announcesProposal,
  claimedTripDays,
  claimsEveryDay,
  claimsItineraryChange,
  claimsLongerTrip,
  claimsToRemember,
  daysLeftNote,
  handsOverOnSavedTrip,
  honestReply,
  isConfirmation,
  lengthUnchangedNote,
  missingAnswerReply,
  nothingChangedReply,
  nothingKeptReply,
  notAppliedLead,
  offersChange,
  ownerAddsDaysReply,
  pendingChangeNote,
  planCostsReply,
  preparedChangeReply,
  withoutDanglingLead,
  travelTimesFitNotes,
} from "./honesty";

/**
 * The trip assistant must not say it changed the itinerary when it did not.
 * The first eight cases are real replies, each sent with no change prepared
 * or saved.
 */

const productionClaims = [
  "Your Day 5 is now dedicated to cruise embarkation from Civitavecchia. This major change means your Rome itinerary will be extremely condensed.",
  "Your Day 5 itinerary has been updated to include travel from Rome to Civitavecchia and cruise embarkation.",
  "Day 5 will now include travel from Rome to Civitavecchia and your cruise embarkation.",
  "I've added visiting the Three Bells of Fira viewpoint to your Day 7 itinerary",
  "Parea Tavern has been added for dinner on Day 7 in Santorini, ensuring a delightful evening meal.",
  'Understood. I\'ve added a "Fira Caldera Viewpoint" activity to your Day 7 itinerary, right after photographing the Church of Agios Stylianos.',
  "Understood. I've added the train journey to your Day 1 itinerary. It's now scheduled for 12:00 PM after your arrival.",
  "The Borghese Gallery has been removed from Day 5.",
  "Your itinerary is now structured to align with your flight schedule and hotel logistics, optimizing your time by grouping activities efficiently.",
];

// Promises with nothing behind them; the first is a live reply.
const promises = [
  "I'll update your accommodation to Residencia Livia Milena in Santa Maria for your trip to Espargos, Cape Verde.",
  "Let me move the Vatican to Day 2.",
  "I'm going to add a sunset walk to Day 3.",
  "Actualizaré tu alojamiento en Santa Maria.",
  "Voy a añadir la cena al día 3.",
  "Aggiornerò il giorno 2 con il museo.",
  "Sto per spostare il museo al giorno 3.",
  "Vou atualizar o seu hotel.",
  "Adicionarei o jantar ao dia 3.",
  // A live reply with nothing prepared, and its kin.
  "You got it! I'll create a new romantic Austin itinerary for two, focusing on good local food.",
  "Let me build a slower version of Day 2.",
  "Voy a crear un nuevo itinerario para Austin.",
  "Creerò un nuovo itinerario romantico.",
  "Vou criar um novo roteiro para Austin.",
];

const otherLanguageClaims = [
  "He añadido la cena en Parea al día 7.",
  "La cena ha sido añadida al día 7.",
  "El día 5 ahora incluye el traslado a Civitavecchia.",
  "Ho aggiunto una cena al giorno 7.",
  "Il giorno 5 è stato aggiornato con l'imbarco.",
  "La cena è stata aggiunta al giorno 7.",
  "Adicionei o jantar ao dia 7.",
  "O dia 5 foi atualizado com o embarque.",
  "A viagem de comboio foi adicionada ao dia 1.",
];

// The wizard assistant reshapes whole trips; the first is a live reply for
// an edit that still waited for Apply.
const restructuringClaims = [
  "No problem! I've condensed your Rome trip into 3 exciting days.",
  "I rearranged Days 1 and 2 so the Vatican comes first.",
  "He reorganizado los días 1 y 2.",
  "Ho accorciato il viaggio a 3 giorni.",
  "Ho scambiato il giorno 1 e il giorno 2.",
  "Encurtei a viagem para 3 dias.",
];

const honest = [
  "Your Rome itinerary would be updated to include the Monument to Victor Emmanuel II on Day 3.",
  "I can add a boat tour to day 5 if you like.",
  'I\'ve lined up adding "Parea Tavern" to Day 7. Tap "Save to my trip" below.',
  "My apologies for the confusion. You are absolutely right, it hasn't been added.",
  "The Colosseum has been standing since 80 AD, so book ahead.",
  "Day 5 currently shows the Borghese Gallery and Gardens.",
  "Puedo añadir un paseo en barco al día 5.",
  "Posso aggiungere un giro in barca al giorno 5.",
  "Posso adicionar um passeio de barco ao dia 5.",
  "No he cambiado nada todavía.",
  "Non ho modificato nulla.",
  "Não alterei nada.",
  // Offers, questions and refusals are not promises.
  "Would you like me to add a boat tour to day 5?",
  "Tell me the day and I can move it there.",
  "I will not add anything without your say-so.",
  "I'll put together a few options for Day 3.",
  "No voy a cambiar nada sin tu confirmación.",
  "Non aggiornerò nulla senza conferma.",
  "Não vou alterar nada sem a sua confirmação.",
  // "Reviewed" is not "revised": these only say the plan was checked.
  "I've reviewed your plan and it looks balanced.",
  "He revisado tu plan y está muy bien equilibrado.",
  "Ho rivisto il tuo piano: è ben bilanciato.",
  "Revisei o seu plano e está equilibrado.",
];

// As a terser model writes them: the verb first, with nobody doing it.
const terseClaims = [
  "Added a gelato stop to Day 2.",
  "Moved the museum to the morning.",
  "Sure! Replaced your dinner with a cheaper place.",
  "Done: removed the walking tour from Day 3.",
  "Happy to help\nSwapped 2 activities on Day 1.",
  "Añadido un café al día 2.",
  "Cambiada la cena del día 3.",
  "Aggiunta una gelateria al giorno 2.",
  "Aggiunto l'Uffizi al giorno 2.",
  "Spostato il museo alla mattina.",
  "Adicionada uma parada para sorvete no dia 2.",
  "Movido o museu para a manhã.",
];

// A route or trip said to be what it now is, with nothing changed: "Your route is now: Orlando (2 days) → …".
const nowIsClaims = [
  "Your route is now: Orlando (2 days) → Key West (2 days) → Miami (2 days), ending with a flight back from Miami as requested.",
  "The itinerary is now: Orlando → Miami.",
  "Tu ruta ahora es: Orlando → Key West → Miami.",
  "Il tuo percorso ora è: Orlando → Key West → Miami.",
  "O seu roteiro agora é: Orlando → Key West → Miami.",
];

describe("claimsItineraryChange", () => {
  it.each(nowIsClaims)("catches a route said to be what it now is: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each([
    "Your route could start in Orlando and end in Miami: press the button to plan it.",
    "Right now the trip ends in Miami.",
  ])("leaves a route it only offers alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  it.each(productionClaims)("catches a production false claim: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each(otherLanguageClaims)("catches the same claim in es/it/pt: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each(restructuringClaims)("catches a restructuring claim: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each(terseClaims)("catches a claim with no subject: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each(promises)("catches a promise: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each([
    "Added bonus: the market is open on Sundays.",
    "Changed your mind? Just tell me.",
    "Updated prices are on the museum's website.",
    "Moved by the view? Stay for the sunset.",
    "The museum moved the entrance to the side street.",
    "They added a second tram line last year.",
    "Cambiado de sitio en 1990, el mercado sigue abierto.",
    "Aggiunto alla lista UNESCO nel 1980, merita una visita.",
    "Removido em 1950, o portão original está no museu.",
  ])("leaves an answer that only starts like one alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  it.each(honest)("leaves an honest reply alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  it("is false for nothing at all", () => {
    expect(claimsItineraryChange("")).toBe(false);
    expect(claimsItineraryChange(undefined)).toBe(false);
  });

  // A traveller landing at midnight asked to keep Day 1 empty and read "I've left
  // Day 1 blank…" with nothing changed.
  it.each([
    "I've left Day 1 blank so you can rest after your night flight.",
    "I have kept Day 1 free for your arrival.",
    "I've left the first day open.",
    "He dejado el día 1 libre para que descanses.",
    "Ho lasciato il giorno 1 libero per il tuo arrivo.",
    "Deixei o dia 1 livre para você descansar.",
  ])("catches a day said to be left empty: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  // Several days, and in Spanish, Italian and Portuguese the word for free before them too.
  it.each([
    "I've left the last two days free for shopping.",
    "I have kept Days 5 and 6 open.",
    "We've left both days empty, as you asked.",
    "I've left the arrival day clear.",
    "He dejado los dos últimos días libres para que descanséis.",
    "He dejado libres los días 5 y 6.",
    "Hemos dejado el último día vacío.",
    "Ho lasciato gli ultimi due giorni liberi.",
    "Ho lasciato liberi i giorni 5 e 6.",
    "Ho lasciato l'ultimo giorno libero.",
    "Deixei os dois últimos dias livres.",
    "Deixei livres os dias 5 e 6.",
  ])("catches days said to be left empty: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each([
    "I can leave the last two days free if you like.",
    "He dejado intactos los días libres que ya tenías.",
    "Puedo dejar los dos últimos días libres si quieres.",
    "Ho lasciato invariati i giorni liberi.",
    "Deixei intactos os dias livres.",
  ])("leaves free days kept as they were, or an offer, alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  it.each([
    "I've left your plan as it is.",
    "I've left Day 1 as it was.",
    "Day 1 is free from noon, so the museum fits there.",
    "Ho lasciato il piano com'era.",
  ])("leaves what was left as it was alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  // A traveller said "I'll send you the restaurants, don't remove anything" and
  // was told "I couldn't make that change": the promise waited for their list.
  it.each([
    "Claro! Assim que você me enviar os nomes, vou adicionar cada restaurante no dia mais próximo, sem remover nada.",
    "Perfeito, vou adicionar os restaurantes quando você me passar a lista.",
    "Sure! Once you send me the list, I'll add each one to the day it fits best.",
    "I'll add them as soon as you tell me which bars you have in mind.",
    "¡Claro! En cuanto me pases los nombres, voy a añadir cada uno al mejor día.",
    "Certo! Appena mi mandi i nomi, aggiungerò ogni ristorante al giorno più adatto.",
  ])("leaves a promise that waits for the traveller's list alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  it("still catches a promise next to a question, and a claim next to a wait", () => {
    expect(claimsItineraryChange("Vou adicionar o Madalosso no dia 3. Quer que eu inclua mais algum?")).toBe(true);
    expect(claimsItineraryChange("Vou adicionar o Madalosso no dia 3. Quando você me passar os outros, adiciono também.")).toBe(true);
    expect(claimsItineraryChange("I've added the Madalosso to Day 3. Once you send the others, I'll add them too.")).toBe(true);
  });
});

// Live replies sent with no change attached, and how they read in es/pt.
const handedOver = [
  // Production, with no change attached: a day that never came back empty.
  "Here is a blank Day 1 ready to save, since you'll be landing at midnight.",
  "Here's an empty Day 3, so you can rest.",
  "Aquí tienes el día 1 libre para descansar.",
  "Ecco il giorno 1 libero per il tuo arrivo.",
  "Aqui está o dia 1 livre para você descansar.",
  "Ho ricevuto la tua conferma.\n\nEcco la proposta per rimuovere Restaurace Mlejnice dal Giorno 2. Se sei d'accordo, fammelo sapere.",
  "Ok, I'll propose adding a Beer Spa on Day 2. I'll place it in the afternoon.\n\nHere is the proposed addition:",
  "Got it. I will propose shifting your entire trip to start on October 17th.",
  "I can certainly help with that. On Day 9, I propose replacing the Tsukiji Outer Market with Ameyoko.",
  "Ho capito. Per rimuovere il Restaurace Mlejnice dal Giorno 2, ti propongo la seguente modifica:",
  "Here's a proposal to add a pub experience to Day 3.",
  "Aquí tienes la propuesta para quitar la cena del día 2.",
  "Aqui está a proposta para remover o jantar do dia 2.",
  // A new day handed over with no change: four replies on one trip.
  "Aqui está o novo Dia 15 em Dublin para completar a sua viagem, pronto para salvar.",
  "Aqui está um dia extra (Dia 15) pronto para salvar, explorando as belas paisagens costeiras de Howth.",
  "Aqui está a sugestão para incluir a viagem entre os dias da sua rota de autocaravana, pronta para salvar.",
  "Here's a new Day 15 in Dublin with Howth and Malahide Castle.",
  "Here are 7 new days, ready to save: Kyoto, Nara and Osaka.",
  "Here are 3 new days in the Algarve: beaches, Lagos and Sagres.",
  "Ready to swap Days 1 and 2: the museum moves to Monday.",
  "Aquí tienes un nuevo día 6 con una clase de cocina.",
  "Aquí tienes 7 días nuevos, listos para guardar.",
  "Ecco un nuovo giorno 6 con un corso di cucina.",
  "Ecco 7 nuovi giorni, pronti da salvare.",
  // A change shown by its effect, or a plan said to be made for them, with nothing prepared: asked to walk instead
  // of driving, which no change to the plan can do.
  "Here's how your switch from driving to walking will affect your days, with shorter hops.",
  "Here is how this change would shape your trip.",
  "Here is the plan tailored for walking.",
  "Here's your itinerary adjusted for a slower pace.",
];
const offers = [
  "Certo, posso rimuovere la cena al Restaurace Mlejnice dal tuo itinerario del Giorno 2.",
  "I can add nightclubs to your itinerary on nights 2, 4, and 6.",
  "I can certainly propose adding Lucky's Souvlakis to your itinerary for Day 7",
  "Vuoi che ti suggerisca un'opzione per una gita in battello da aggiungere al tuo piano?",
  "Would you like me to add a beer spa on Day 2?",
  "Puedo quitar la cena del día 2.",
  "Posso adicionar um passeio de barco no dia 2.",
];
const notOffers = [
  "Non posso aggiungere attività al giorno 3: è il giorno della partenza.",
  "I can't add that, the venue closed.",
  "No puedo reemplazarlo por completo.",
  "Your itinerary has you visiting the castle on Day 1 at 9:00.",
  "Il bus 59 è un'ottima alternativa per raggiungere il centro.",
  "Here's the plan for Day 2: the market, then lunch.",
  "Ecco il piano per il giorno 2.",
  // Saving, or a day trip, is a fine thing to talk about.
  "Your trip is ready to save: tap Save trip to keep it.",
  "Sua viagem está pronta para salvar quando quiser.",
  "Here's an extra day trip idea: Howth, 30 minutes by DART.",
  "Here's a new day-trip option if you want one: Glendalough.",
  // Answers about how things work, and the plan as it is.
  "Here's how the page shows the way between stops: walking under about 1 km, a ride for longer hops.",
  "Here's how long the walk takes: about 20 minutes.",
  "Here's how much walking would affect Day 2: about 10 minutes more.",
  "Here's how the trip takes shape: the castle on Day 1, the gallery on Day 2.",
  "Here is the plan for your first day: the castle, then lunch.",
];

// How the days will be, promised with nothing prepared.
const planPromises = [
  "Sounds good! I'll make sure every single stop fits into your days.",
  "We'll ensure that all the sights you named are in the plan.",
  "I will also see to it that your evenings and the dinners stay close to the hotel.",
  "Me aseguraré de que cada actividad tenga su sitio.",
  "Voy a asegurarme de incluir todos los lugares que quieres ver.",
  "Mi assicurerò che ogni giornata sia piena.",
  "Farò in modo che tutte le attività ci stiano.",
  "Vou garantir que todas as atividades caibam no roteiro.",
  "Vou me certificar de que cada dia fique cheio.",
  "Let's keep your days nicely packed!",
  "We'll keep every day full.",
  "Vamos a mantener los días llenos y aprovechar tu estancia.",
  "Manterremo le giornate belle piene.",
  "Vamos manter os dias bem aproveitados e cheios de atrações.",
  "Mantendremos el itinerario completo y lleno de actividades.",
  "Terremo il programma bello ricco.",
  "Vou manter o roteiro bem completo.",
];
const noPlanPromises = [
  "Once you send me the list, I'll make sure every place is in the plan.",
  "I'll make sure to explain it better next time.",
  "I'll keep the plan as it is.",
  "I'll make sure you have a great day by the river.",
  "Let's keep the day free for the beach.",
  "Make sure your days start early: the museum fills up by 10:00.",
  "No me aseguraré de que cada día sea igual.",
  "Non farò in modo che tutte le tappe cambino.",
  "Não vou garantir que todas as atividades caibam.",
];

describe("announcesProposal", () => {
  it.each(planPromises)("catches a promise about the days: %s", (text) => {
    expect(announcesProposal(text)).toBe(true);
  });

  it.each(noPlanPromises)("leaves other words about making sure alone: %s", (text) => {
    expect(announcesProposal(text)).toBe(false);
  });

  it.each(handedOver)("catches a change handed over: %s", (text) => {
    expect(announcesProposal(text)).toBe(true);
  });

  it.each([...offers, ...notOffers])("leaves an offer or an answer alone: %s", (text) => {
    expect(announcesProposal(text)).toBe(false);
  });
});

describe("offersChange", () => {
  it.each(offers)("catches an offer: %s", (text) => {
    expect(offersChange(text)).toBe(true);
  });

  it.each(notOffers)("leaves a refusal or an answer alone: %s", (text) => {
    expect(offersChange(text)).toBe(false);
  });
});

describe("isConfirmation", () => {
  it.each(["ok", "si", "sì", "Si aggiungi", "ok giorno 2", "Yes", "yes please", "Please do that", "dale", "va bene", "sim, pode ser", "vale!"])(
    "is a short yes: %s",
    (text) => {
      expect(isConfirmation(text)).toBe(true);
    }
  );

  it.each(["no dobbiamo partire", "grazie", "il giorno 2", "si piove?", "okay let's add the boat trip on day two please", "togliamo il ristorante alla sera", ""])(
    "is not: %s",
    (text) => {
      expect(isConfirmation(text)).toBe(false);
    }
  );
});

describe("the replies the server puts in their place", () => {
  const languages = ["en", "es", "it", "pt"];

  it.each(languages)("never claim a change themselves (%s)", (lng) => {
    expect(claimsItineraryChange(nothingChangedReply(lng))).toBe(false);
    expect(claimsItineraryChange(preparedChangeReply(lng))).toBe(false);
  });

  it.each(languages)("name the trip page's own Edit button, as the page labels it (%s)", (lng) => {
    // Duplicated from the message files (this is an API route, outside
    // next-intl), so drift is caught here.
    const trips = JSON.parse(readFileSync(join(process.cwd(), "messages", lng, "trips.json"), "utf8"));
    expect(nothingChangedReply(lng)).toContain(`"${trips.detail.editTrip}"`);
  });

  it("says a change is prepared, which stays true once it is applied", () => {
    expect(preparedChangeReply("it")).toBe("Ho preparato questa modifica.");
    expect(preparedChangeReply("en")).not.toMatch(/saved|tap/i);
  });

  it("falls back to English for other languages", () => {
    expect(nothingChangedReply("fr")).toBe(nothingChangedReply("en"));
    expect(nothingChangedReply(undefined)).toBe(nothingChangedReply("en"));
  });
});

// Live replies to a hotel address and to flight times, each with
// no action; the assistant only sees the last few messages afterwards.
const memoryClaims = [
  "Your accommodation at Parral 14 Boutique in Condesa for your Mexico City trip has been noted.",
  "Your flight times for Mexico City on November 23rd and 27th, 2026, have been recorded. I've identified key considerations for your arrival and departure days to ensure smooth travel.",
  "I've noted that you'll be staying in Santa Maria for the entire trip, even though your flight arrives in Espargos.",
  "Noted! I'll keep that in mind.",
  // A promise about how the plan will be kept, with nothing changed.
  "Since you don't have a car, I'll keep your itinerary reliant on trains, public transit, and walking.",
  "I'll make sure your plan stays focused on public transport.",
  "We will keep the trip car-free.",
  // "Noted that…" opens a reply the same way, with nothing kept.
  "Noted that you are starting your trip from Toronto! You can change the trip's dates to match your flights.",
  "Noted, that you fly in from Toronto.",
  "Anotado que sales desde Toronto.",
  "Annotato che parti da Toronto.",
  "He tomado nota de tu hotel en Santa Maria.",
  "Tu vuelo queda anotado.",
  "Ho preso nota del tuo volo.",
  "Tomei nota do seu hotel.",
  "Anotei o voo de regresso.",
];

const notMemoryClaims = [
  "Note that the museum closes at 17:00.",
  "I can't keep that here, but you can add it with Edit Trip.",
  "Good to know! Santa Maria has the best beaches on Sal.",
  "Please note the check-in time on your booking.",
  "Noted for its views, Calton Hill is best at sunset.",
  "Notedly, the castle closes early in winter.",
  "I'll keep your plan as it is, since every stop is open that day.",
  "Without a car, the trip relies on trains: the itinerary is built around the station.",
];

describe("claimsToRemember", () => {
  it.each(memoryClaims)("catches a memory claim: %s", (text) => {
    expect(claimsToRemember(text)).toBe(true);
  });

  it.each(notMemoryClaims)("leaves other replies alone: %s", (text) => {
    expect(claimsToRemember(text)).toBe(false);
  });

  it("is false for nothing at all", () => {
    expect(claimsToRemember("")).toBe(false);
    expect(claimsToRemember(null)).toBe(false);
  });
});

describe("nothingKeptReply", () => {
  const languages = ["en", "es", "it", "pt"];

  it.each(languages)("claims neither a change nor a memory (%s)", (lng) => {
    expect(claimsItineraryChange(nothingKeptReply(lng))).toBe(false);
    expect(claimsToRemember(nothingKeptReply(lng))).toBe(false);
  });

  it.each(languages)("names the trip page's own Edit button (%s)", (lng) => {
    const trips = JSON.parse(readFileSync(join(process.cwd(), "messages", lng, "trips.json"), "utf8"));
    expect(nothingKeptReply(lng)).toContain(`"${trips.detail.editTrip}"`);
  });

  it("falls back to English", () => {
    expect(nothingKeptReply("de")).toBe(nothingKeptReply("en"));
  });
});

describe("claims the guard used to miss", () => {
  // Trip-assistant replies sent with nothing prepared or saved.
  const missed = [
    "This update integrates Akihabara into your Tokyo days.",
    "Day 3, now with a sunset cruise on the Seine.",
    "I'm preparing to add Akihabara to Day 2.",
    "I will reconfigure your Day 4 around the museum.",
  ];
  it.each(missed)("catches: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  const offers = [
    "I can integrate a food tour if you like.",
    "Akihabara is great now with the autumn sales on.",
    "Would you like me to reorder Day 2?",
  ];
  it.each(offers)("leaves an offer alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });
});

// "Put" and "adjusted" were known in some languages and forms and not in others: a rating said to be put beside every
// restaurant, and trip dates said to be adjusted, went out with nothing changed.
describe("put and adjusted, in every language and form", () => {
  const missed = [
    "Coloquei a nota de cada restaurante no roteiro, em todos os dias.",
    "Ajustei as datas da viagem para abril.",
    "Inseri o museu no dia 2.",
    "Modifiquei o dia 3 para começar mais tarde.",
    "As datas da viagem foram ajustadas para abril.",
    "O museu foi colocado no dia 2.",
    "Puse el museo en el día 2.",
    "Coloqué la cena en el día 3.",
    "He colocado la cena en el día 3.",
    "Ajusté las fechas del viaje a abril.",
    "El museo ha sido colocado en el día 2.",
    "Ho messo il museo nel giorno 2.",
    "Ho impostato le date del viaggio ad aprile.",
    "Il museo è stato messo nel giorno 2.",
    "Le date del viaggio sono state impostate ad aprile.",
    "I adjusted the trip dates to April.",
    "I set the trip dates to April.",
  ];
  it.each(missed)("catches: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  const honestPuts = [
    "Coloquei algumas ideias abaixo para o dia 3.",
    "Coloquei aqui uma lista de restaurantes perto do hotel.",
    "Não coloquei nada no roteiro.",
    "Posso colocar o museu no dia 2.",
    "Não ajustei as datas.",
    "Puse algunas ideas abajo para el día 3.",
    "No puse nada en el plan.",
    "Ho messo alcune idee qui sotto per il giorno 3.",
    "Ho messo qui una lista di ristoranti vicino all'hotel.",
    "Non ho messo nulla nel piano.",
    "I set out a few options for Day 3 below.",
  ];
  it.each(honestPuts)("leaves an honest reply alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });
});

describe("wizard replies that read as done before Apply", () => {
  // Shapes of live wizard replies that went out without the "Not applied yet"
  // lead while their edit still waited for Apply; places are replaced.
  const readAsDone = [
    "Got it! Day 1 now reflects your later arrival time and includes check-in at your hotel.",
    "Excellent choice! I've incorporated the spa visit into your Day 1.",
    "You're right, Day 2 was getting full! I've shifted some activities around.",
    "No problem at all! I've reverted the activities to your original budget.",
    "The museum visit has been cleared from Day 3.",
    "Here are the updated days.",
    "No problem! Here's a revised Day 2 with a full-day island tour.",
    "Excellent idea! Here's an updated Day 1 that includes time for shopping.",
    "No problem! Here's your updated Day 1, including a stop after you land.",
    "Got it! Here's an updated plan that extends your trip to 7 days.",
    "Here's a revised 9-day plan with the two new cities.",
    "¡Claro! He unificado los tres pueblos en el Día 4.",
    "¡Claro! He intercambiado el contenido del Día 3 y el Día 4.",
    "¡Claro! He modificado el día 6 para incluir el jardín botánico.",
    "¡Claro! He incorporado el free tour en tu día 2.",
    "¡Claro! Aquí tienes el día 3 actualizado con las actividades que pediste.",
    "Ho incorporato il museo nel giorno 2.",
    "Ecco il giorno 3 aggiornato con la cena.",
    "Ecco l'itinerario aggiornato.",
    "Incorporei o museu no dia 2.",
    "Aqui está o seu dia 3 atualizado.",
  ];
  it.each(readAsDone)("catches: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  const suggestions = [
    "Here are some ideas for Day 3.",
    "Here's what Day 2 looks like right now.",
    "Here are some new activities you could add to Day 3.",
    "I can incorporate a food tour into Day 2 if you like.",
    "Your plan reflects your arrival time.",
    "Aquí tienes algunas ideas para el día 3.",
    "Ecco alcune idee per il giorno 3.",
    "Aqui estão algumas ideias para o dia 3.",
  ];
  it.each(suggestions)("leaves a suggestion alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });
});

describe("notAppliedLead", () => {
  it("names the wizard's Apply button in each language", () => {
    expect(notAppliedLead("en")).toContain('"Apply change"');
    expect(notAppliedLead("es")).toContain('"Aplicar cambio"');
    expect(notAppliedLead("it")).toContain('"Applica modifica"');
    expect(notAppliedLead("pt")).toContain('"Aplicar alteração"');
  });
});

describe("the trip assistant's reply, made honest", () => {
  const draft = { type: "apply_draft" as const, applied: false, pending: true, dayNumber: 3, dayCount: 1 };
  const turn = (action: typeof draft | undefined, engineReply: string | null = null) => ({ action, engineReply, language: "en" as const });

  it("drops the model's cards that show a change as done, and keeps the rest", async () => {
    const reply = {
      summary: "Day 3 has room for a pub.",
      cards: ["confirmation", "activity_added", "activity_replacement", "activity_suggestion", "tip"].map((type) => ({ type })),
    };
    await honestReply(reply as never, turn(undefined));
    expect(reply.cards).toEqual([{ type: "tip" }]);
  });

  it("replaces a claimed change when nothing was prepared, and drops the model's own action", async () => {
    const reply = { summary: "Done! I have added Howth to your Day 4.", cards: [], action: { type: "remove_activity", applied: true } };
    const result = await honestReply(reply as never, turn(undefined));
    expect(result).toEqual({ guarded: true, pendingNote: undefined });
    expect(reply.summary).toBe(nothingChangedReply("en"));
    expect(reply.action).toBeUndefined();
  });

  it("replaces a claimed memory", async () => {
    const reply = { summary: "Noted! I will remember that you love jazz.", cards: [] };
    expect((await honestReply(reply as never, turn(undefined))).guarded).toBe(true);
    expect(reply.summary).toBe(nothingKeptReply("en"));
  });

  it("with a change prepared, says so and adds the note about its button; the engine's own words stay", async () => {
    const chat = { summary: "Done! I have added Wigwam to Day 3.", cards: [] };
    const fromChat = await honestReply(chat as never, turn(draft));
    expect(chat.summary).toBe(preparedChangeReply("en"));
    expect(fromChat.pendingNote).toBe(pendingChangeNote("en", "Save to my trip"));
    const engine = { summary: "Done! I have added Wigwam to Day 3 and saved it.", cards: [] };
    await honestReply(engine as never, turn(draft, "Done! I have added Wigwam to Day 3 and saved it."));
    expect(engine.summary).toBe("Done! I have added Wigwam to Day 3 and saved it.");
    expect((engine as { action?: unknown }).action).toEqual(draft);
  });

  it("lets a prepared change be announced as a proposal, and leaves an honest reply alone", async () => {
    const proposal = { summary: "Here is the proposal: Wigwam on Day 3.", cards: [] };
    expect((await honestReply(proposal as never, turn(draft))).guarded).toBe(false);
    const honest = { summary: "Day 2 is quieter: two museums and a long lunch.", cards: [] };
    expect(await honestReply(honest as never, turn(undefined))).toEqual({ guarded: false, pendingNote: undefined });
    expect(honest.summary).toBe("Day 2 is quieter: two museums and a long lunch.");
  });

  it("replaces a change said to be ready to save when nothing came with it", async () => {
    const reply = {
      summary: "I can't create PDF files. Your Lisbon and public transport plan is all set and ready to save!",
      cards: [],
    };
    expect((await honestReply(reply as never, turn(undefined))).guarded).toBe(true);
    expect(reply.summary).toBe(nothingChangedReply("en"));
    // With the change attached, the same words are true and stay.
    const ready = { summary: "Your new Day 3 is ready to save.", cards: [] };
    expect((await honestReply(ready as never, turn(draft, "Your new Day 3 is ready to save."))).guarded).toBe(false);
    expect(ready.summary).toBe("Your new Day 3 is ready to save.");
  });
});

// On the saved trip's page the trip is already saved, so "ready to save" can only hand a change over. The planner
// may say "your trip is ready to save" of a new plan, so this is read on the trip page only.
describe("handsOverOnSavedTrip", () => {
  it.each([
    // The kind of reply that went out on the trip page with nothing attached.
    "I can't create PDF files. Your Lisbon and public transport plan is all set and ready to save!",
    "Your new Day 3 is ready to save.",
    "The changes are ready to apply.",
    "All done, and ready for you to save!",
    "Your changes are all set.",
    "Tu nuevo día 3 está listo para guardar.",
    "Los cambios están listos para aplicar.",
    "Il tuo nuovo giorno 3 è pronto da salvare.",
    "Le modifiche sono pronte da applicare.",
    "O seu novo dia 3 está pronto para salvar.",
    "As mudanças estão prontas para aplicar.",
  ])("counts as a change handed over: %s", (text) => {
    expect(handsOverOnSavedTrip(text)).toBe(true);
  });

  it.each([
    "Your trip is saved: it opens on any device.",
    "You're all set for an early start on Day 2: the castle opens at 9:00.",
    "Your plan is all set for the castle on Day 1.",
    "Trains already link every city, and the walks between stops are short.",
    "Il treno per Monaco parte alle 9:00 dalla stazione centrale.",
    "",
  ])("leaves an answer alone: %s", (text) => {
    expect(handsOverOnSavedTrip(text)).toBe(false);
  });

  it("is not read in the planner, where a new plan is ready to save", () => {
    expect(announcesProposal("Your trip is ready to save: tap Save trip to keep it.")).toBe(false);
  });
});

describe("announcedButMissing", () => {
  // Three live replies to "Qual è il gran totale": no number in any.
  const empty = [
    "Certo! Ecco un calcolo del costo totale stimato per il tuo viaggio, includendo le informazioni che mi hai fornito finora.",
    "Mi scuso! Sembra che il costo totale non sia stato incluso nella mia risposta precedente. Ecco il calcolo completo per il tuo viaggio stimato.",
    "Mi scuso ancora per l'inconveniente! Ecco il calcolo completo del costo totale stimato per il tuo viaggio.",
    "Sure! Here's a breakdown of the total cost for your trip.",
    "¡Claro! Aquí tienes el cálculo del presupuesto total.",
    "Claro! Aqui está o cálculo do custo total da sua viagem.",
  ];
  it.each(empty)("catches an announced total that never came: %s", (text) => {
    expect(announcedButMissing(text)).toBe("cost");
  });

  it("catches an announced list, and a reply that ends on a colon", () => {
    expect(announcedButMissing("Here's a list of great spots for dinner.")).toBe("other");
    expect(announcedButMissing("These would fit well on day 3:")).toBe("other");
  });

  const answered = [
    "The activities come to about 1,240 EUR; with hostels (8 nights at 20-50 EUR) and flights (800-1,200 EUR) the trip is roughly 2,200-3,100 EUR.",
    "Ecco il calcolo: attività 1.240 EUR, ostelli 160-400 EUR, voli 800-1.200 EUR. Totale circa 2.200-2.840 EUR.",
    "Here's a list of great spots: A Cevicheria, Taberna da Rua das Flores and Cervejaria Ramiro.",
    "Day 3 is the busiest, so book the castle ahead.",
    "I can give you a cost estimate if you tell me your dates.",
    "",
  ];
  it.each(answered)("leaves an answer that gives what it announces alone: %s", (text) => {
    expect(announcedButMissing(text)).toBeNull();
  });
});

describe("the replies that stand in for a missing answer", () => {
  const costs = { currency: "USD", total: 13400, shown: { currency: "EUR", total: 12345 } };

  it("gives the plan's activity total in the currency the traveller sees", () => {
    expect(planCostsReply("en", costs)).toBe(
      "The activities in your plan come to about 12,345 EUR per person. Hotels and flights aren't in the plan, so add those on top."
    );
    expect(planCostsReply("it", costs)).toContain("circa 12.345 EUR");
    expect(planCostsReply("es", costs)).toContain("unos 12.345 EUR");
    expect(planCostsReply("pt", costs)).toContain("cerca de 12.345 EUR");
    expect(planCostsReply("en", { currency: "USD", total: 13400 })).toContain("13,400 USD");
  });

  it("asks for one thing at a time when a list never came", () => {
    for (const l of ["en", "es", "it", "pt"]) expect(missingAnswerReply(l).length).toBeGreaterThan(20);
    expect(missingAnswerReply("it")).toMatch(/^Non sono riuscito/);
  });
});

describe("more claims the guard used to miss", () => {
  // "I've finalized your trip with the best picks" came with nothing changed, and they left without saving.
  it.each([
    "I've finalized your Rome trip with the best picks for every day.",
    "I have tailored your 5-day itinerary to a slower pace.",
    "We've optimized the route so you walk less.",
    "I've finalized Day 3 with a sunset cruise.",
    "He finalizado tu viaje a Roma con los mejores sitios.",
    "Personalicé tu itinerario para que sea más tranquilo.",
    "Ho finalizzato il tuo viaggio a Roma con i posti migliori.",
    "Ho ottimizzato l'itinerario per camminare meno.",
    "Finalizei sua viagem a Roma com os melhores lugares.",
    "Personalizei o roteiro para um ritmo mais calmo.",
  ])("catches a trip said to be finished or fitted to them: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(true);
  });

  it.each([
    "I can tailor Day 2 to your budget.",
    "I've tailored these picks to your love of seafood:",
    "I've tailored the suggestions for your trip below.",
    "I've curated a list of the best pizza spots near your hotel.",
    "Would you like me to finalize your trip?",
    "I haven't finalized your trip yet.",
    "Your itinerary is tailored to a relaxed pace already.",
    "No he finalizado tu viaje todavía.",
    "He adaptado las sugerencias para tu viaje.",
    "Non ho finalizzato il tuo viaggio, ma posso farlo.",
    "Ho migliorato i consigli per il tuo viaggio.",
    "Não finalizei sua viagem ainda.",
    "Personalizei as dicas para a sua viagem.",
  ])("leaves an offer, or picks fitted to them, alone: %s", (text) => {
    expect(claimsItineraryChange(text)).toBe(false);
  });

  it("catches a day said to be free, in each language", () => {
    expect(claimsItineraryChange("Com certeza! O dia 22 de dezembro e o dia 2 de janeiro estão agora livres para você aproveitar como preferir.")).toBe(true);
    expect(claimsItineraryChange("Day 3 is now free for you to explore.")).toBe(true);
    expect(claimsItineraryChange("I've freed up Day 4.")).toBe(true);
    expect(claimsItineraryChange("El día 2 ahora está libre.")).toBe(true);
    expect(claimsItineraryChange("Il giorno 2 ora è libero.")).toBe(true);
    // An offer, or a fact about a place, is not a claim.
    expect(claimsItineraryChange("I can leave Day 3 free if you like.")).toBe(false);
    expect(claimsItineraryChange("Entry is free on the first Sunday of the month.")).toBe(false);
  });

  it("catches a reply that ends on a colon, even after figures", () => {
    const reply = "Com certeza! O dia 22 de dezembro e o dia 2 de janeiro estão livres. Aqui estão as atualizações:";
    expect(announcedButMissing(reply)).toBe("other");
    expect(withoutDanglingLead(reply)).toBe("Com certeza! O dia 22 de dezembro e o dia 2 de janeiro estão livres.");
    expect(announcedButMissing("Day 1 costs about 120 EUR. Here's how the revised costs look for your trip:")).toBe("cost");
    expect(withoutDanglingLead("No colon here.")).toBe("No colon here.");
  });

  it("knows a reply that says the trip got longer", () => {
    expect(claimsLongerTrip("Esto extiende el viaje un día más.")).toBe(true);
    expect(claimsLongerTrip("I've added two extra days in Kyoto.")).toBe(true);
    expect(claimsLongerTrip("Ho aggiunto un giorno in più a Firenze.")).toBe(true);
    expect(claimsLongerTrip("Adicionei mais um dia em Lisboa.")).toBe(true);
    expect(claimsLongerTrip("Day 3 now ends with dinner in Gion.")).toBe(false);
  });

  it("reads how many days a reply says the whole trip has", () => {
    expect(claimedTripDays("I've updated your trip to have 16 days, starting in Paris.")).toBe(16);
    expect(claimedTripDays("Your itinerary now has 16 days.")).toBe(16);
    expect(claimedTripDays("Here's your 16-day itinerary across six cities.")).toBe(16);
    expect(claimedTripDays("Ho portato il viaggio a 16 giorni.")).toBe(16);
    expect(claimedTripDays("Ecco il tuo itinerario di 16 giorni.")).toBe(16);
    expect(claimedTripDays("He ampliado el viaje a 16 días.")).toBe(16);
    expect(claimedTripDays("Aquí tienes tu itinerario de 16 días.")).toBe(16);
    expect(claimedTripDays("Aqui está a sua viagem de 16 dias.")).toBe(16);
    // Days that aren't the whole trip's.
    expect(claimedTripDays("Paris gets 4 days, then Berlin.")).toBeNull();
    expect(claimedTripDays("Day 2 now opens your 3-day stay in Paris.")).toBeNull();
    expect(claimedTripDays("I've added an extra day of beaches.")).toBeNull();
    expect(claimedTripDays("Day 16 ends in Budapest.")).toBeNull();
    expect(claimedTripDays("The first 6 days are in Paris.")).toBeNull();
  });
});

describe("the notes for a change in parts and for one waiting for the button", () => {
  it("names the days still to do, and how to ask for them", () => {
    expect(daysLeftNote("en", [7, 8, 9])).toBe(`(Days 7, 8, 9 aren't changed yet: say "continue" and I'll do the same there.)`);
    expect(daysLeftNote("it", [13])).toContain(`"continua"`);
  });

  it("names the trip page's button", () => {
    expect(pendingChangeNote("en", "Save to my trip")).toBe(`Not saved yet: tap "Save to my trip" below to update your trip.`);
    expect(pendingChangeNote("pt", "Salvar na minha viagem")).toContain(`"Salvar na minha viagem"`);
  });

  // The ideas themselves, not a promise of ideas.
  it("tells an editor that only the owner adds days, with the ideas for those days", () => {
    expect(ownerAddsDaysReply("en", 3, ["Day 4: Guimarães for the day.", "Day 5: Braga and Bom Jesus."])).toBe(
      "Only the trip owner can add days, so the trip stays at 3 days. Ideas for those days, to suggest to them:\n- Day 4: Guimarães for the day.\n- Day 5: Braga and Bom Jesus."
    );
    expect(ownerAddsDaysReply("it", 3, [])).toBe("Solo il proprietario del viaggio può aggiungere giorni, quindi il viaggio resta di 3 giorni.");
  });

  it("counts a one-day trip in the singular", () => {
    expect(ownerAddsDaysReply("en", 1, [])).toBe("Only the trip owner can add days, so the trip stays at 1 day.");
    expect(ownerAddsDaysReply("es", 1, [])).toContain("sigue teniendo 1 día.");
    expect(lengthUnchangedNote("it", 1)).toContain("resta di 1 giorno:");
    expect(lengthUnchangedNote("pt", 1)).toContain("continua com 1 dia:");
  });
});

describe("travelTimesFitNotes: what holding a day to their times did", () => {
  const fit = { day: 1, from: "15:30", until: null, moved: [] as string[], shortened: [] as string[], left: [] as string[] };

  it("says what moved after a landing, what was cut before a flight and what came out, one note each", () => {
    expect(travelTimesFitNotes("en", { ...fit, arrives: "14:00", moved: ["Louvre", "Orsay"] })).toEqual([
      "(Day 1: you arrive at 14:00, so I moved Louvre, Orsay to after 15:30.)",
    ]);
    expect(
      travelTimesFitNotes("en", { ...fit, day: 5, from: null, until: "11:00", leaves: "14:00", shortened: ["Grand Palace"], left: ["Lunch at Baan Khanitha"] }),
    ).toEqual([
      "(Day 5: you leave at 14:00, so I shortened Grand Palace to end by 11:00.)",
      "(Day 5: there's no time for Lunch at Baan Khanitha around your travel, so I left it out.)",
    ]);
  });

  it("names the ride on a day that goes from one place to another", () => {
    expect(travelTimesFitNotes("en", { ...fit, day: 3, leaves: "10:00", arrives: "13:00", from: "13:20", until: "09:30", journey: true, moved: ["Cathedral"] })).toEqual([
      "(Day 3: you travel from 10:00 to 13:00, so I moved Cathedral to after 13:20.)",
    ]);
  });

  it("counts what came out, in each language", () => {
    const two = { ...fit, arrives: "22:30", left: ["Museum", "Dinner"] };
    expect(travelTimesFitNotes("en", two)).toEqual(["(Day 1: there's no time for Museum, Dinner around your travel, so I left them out.)"]);
    expect(travelTimesFitNotes("es", two)[0]).toContain("los he quitado");
    expect(travelTimesFitNotes("it", { ...two, left: ["Museo"] })[0]).toContain("l'ho tolto");
    expect(travelTimesFitNotes("pt", two)[0]).toMatch(/^\(Dia 1: /);
  });

  it("says nothing when nothing changed", () => {
    expect(travelTimesFitNotes("en", { ...fit, arrives: "14:00" })).toEqual([]);
  });
});

describe("claimsEveryDay", () => {
  it.each([
    "I've updated all 13 days of your trip to include a mix of activities.",
    "I've updated Day 1 and all the other days across your trip.",
    "I've added local food spots to every day of your itinerary.",
    "Your lunches changed across all days for budget-friendly options.",
    "He añadido restaurantes para todos los días.",
    "He cambiado los 9 días del viaje.",
    "Ho aggiornato tutti i giorni del viaggio.",
    "Ho aggiunto cibo locale in tutti i giorni.",
    "Escolhi restaurantes para todos os dias.",
    "Mudei todos os 8 dias da viagem.",
  ])("hears it: %s", (text) => {
    expect(claimsEveryDay(text)).toBe(true);
  });

  it.each([
    "I've added the market to Day 2: it's open every day.",
    "Ho aggiunto il mercato, aperto tutti i giorni.",
    "El mercado abre todos los días.",
    "O mercado abre todos os dias.",
    "You have 3 days left to fill.",
    "",
  ])("doesn't in: %s", (text) => {
    expect(claimsEveryDay(text)).toBe(false);
  });
});
