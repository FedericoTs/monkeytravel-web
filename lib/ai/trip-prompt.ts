import type { TripCreationParams, TripVibe, UserProfilePreferences } from "@/types";
import type { SupportedLanguage } from "@/lib/ai/language";
import type { OutlineDay } from "@/lib/ai/trip-outline";
import type { KnownPlace } from "@/lib/ai/known-places";
import { closuresFor, isClosedPlace, longClosuresLine } from "@/lib/ai/long-closures";
import { altitudeLine } from "@/lib/ai/altitude";
import { paceBudgetPromptClause } from "@/lib/trip/pace";
import { ACTIVITY_TYPES } from "@/lib/trip/activity-type";
import { addIsoDays, tripSpanDays } from "@/lib/dates/iso-date";
import type { Arrival, ChildAgeBand, ChosenTripIntent, Departure } from "@/lib/wizard/answers";

/**
 * The prompt a trip is generated with: the shared chat prefix every
 * generation sends (buildStaticChatHistory), the request's own prompt
 * (buildUserPrompt), and the profile, scheduling and language sections they
 * and the day and activity regenerations include.
 */

/** How the plan names each diet; the assistant that edits a plan uses the same words. */
const DIET_LABELS: Record<string, string> = {
  "vegetarian": "Vegetarian (no meat or fish)",
  "vegan": "Vegan (no animal products)",
  "halal": "Halal (Islamic dietary laws)",
  "kosher": "Kosher (Jewish dietary laws)",
  "gluten-free": "Gluten-Free",
};

/**
 * Build profile preferences section for the prompt
 * Includes dietary restrictions, travel styles, and accessibility needs
 */
function buildProfilePreferencesSection(profilePreferences?: UserProfilePreferences): string {
  if (!profilePreferences) return "";

  const sections: string[] = [];

  // Dietary preferences - CRITICAL for food recommendations
  if (profilePreferences.dietaryPreferences && profilePreferences.dietaryPreferences.length > 0) {
    const formatted = profilePreferences.dietaryPreferences.map(d => DIET_LABELS[d] || d).join(", ");
    sections.push(`- Dietary Requirements: ${formatted}
  IMPORTANT: every place to eat or drink (restaurants, cafés, bars, markets, food tours) MUST suit these needs. Choose real, named, long-established places well known for these options, not new or little-known ones; a popular restaurant with clearly marked dishes for these needs is a good choice. In each one's description, say what the traveller can eat there.`);
  }

  // Accessibility needs - affects venue selection
  if (profilePreferences.accessibilityNeeds && profilePreferences.accessibilityNeeds.length > 0) {
    const accessLabels: Record<string, string> = {
      "wheelchair": "Wheelchair accessible",
      "limited-mobility": "Limited mobility (avoid stairs, long walks)",
      "visual": "Visual impairment accommodations",
      "hearing": "Hearing impairment accommodations",
      "sensory": "Sensory-friendly environments",
    };
    const formatted = profilePreferences.accessibilityNeeds
      .map(a => accessLabels[a] || a)
      .join(", ");
    sections.push(`- Accessibility Needs: ${formatted}
  IMPORTANT: All suggested venues MUST be accessible. Avoid locations with stairs, uneven terrain, or limited accessibility.`);
  }

  // Travel styles - influences overall itinerary style
  if (profilePreferences.travelStyles && profilePreferences.travelStyles.length > 0) {
    const styleLabels: Record<string, string> = {
      "adventure": "Adventure-seeker",
      "relaxation": "Relaxation-focused",
      "cultural": "Cultural immersion",
      "foodie": "Food enthusiast",
      "romantic": "Romantic experiences",
      "budget": "Budget-conscious",
      "luxury": "Luxury experiences",
      "solo": "Solo traveler",
      "family": "Family-friendly",
    };
    const formatted = profilePreferences.travelStyles
      .map(s => styleLabels[s] || s)
      .join(", ");
    sections.push(`- Travel Style Preferences: ${formatted}`);
  }

  if (sections.length === 0) return "";

  return `
## Profile Preferences (from user profile)
${sections.join("\n")}
`;
}

/**
 * Build scheduling preferences section for the prompt
 * Uses the user's quiet hours settings to inform activity timing
 * Quiet hours are inverted: if user rests 22:00-08:00, they're active 08:00-22:00
 */
function buildSchedulingPreferencesSection(profilePreferences?: UserProfilePreferences): string {
  if (!profilePreferences) return "";

  const { activeHoursStart, activeHoursEnd } = profilePreferences;

  // Only include if both values are set and reasonable
  if (activeHoursStart === undefined || activeHoursEnd === undefined) return "";
  if (!Number.isInteger(activeHoursStart) || !Number.isInteger(activeHoursEnd)) return "";
  if (activeHoursStart < 0 || activeHoursStart > 23) return "";
  if (activeHoursEnd < 0 || activeHoursEnd > 23) return "";
  // Ensure end is after start with at least a 4-hour window
  if (activeHoursEnd <= activeHoursStart) return "";
  if (activeHoursEnd - activeHoursStart < 4) return "";

  // Format hours nicely (e.g., 8 -> "8:00 AM", 22 -> "10:00 PM")
  const formatHour = (h: number) => {
    const hour12 = h % 12 || 12;
    const ampm = h < 12 ? "AM" : "PM";
    return `${hour12}:00 ${ampm}`;
  };

  const startFormatted = formatHour(activeHoursStart);
  const endFormatted = formatHour(activeHoursEnd);

  return `
## Activity Scheduling Preferences
- User prefers activities between ${startFormatted} and ${endFormatted}
- IMPORTANT: Schedule the first activity of each day no earlier than ${startFormatted}
- IMPORTANT: Ensure all activities end by ${endFormatted} (avoid late-night activities)
- For restaurants: prefer lunch around 12:00-14:00, dinner no later than ${activeHoursEnd - 2}:00
- Allow adequate time for transit between activities
`;
}

interface BuildPromptOptions {
  language?: SupportedLanguage; // Language for AI response
  /**
   * Anchored-trip segment brief (lib/ai/anchors-core.buildSegmentBrief):
   * a deterministic constraint block — fixed commitments, start/end-near
   * context — appended as its own prompt section. Internal only: set by
   * lib/ai/anchored.ts, never by API clients.
   */
  anchorBrief?: string;
  /**
   * Write only days `from`..`to` of the trip, following `outline` for the
   * whole trip (lib/ai/trip-outline.ts). Set by the stream route when a long
   * trip is written in parts at the same time.
   */
  part?: { from: number; to: number; outline: OutlineDay[] };
  /**
   * Places travellers kept for this destination that suit the trip
   * (lib/ai/known-places.ts): the plan is built from them first. A part
   * follows its outline instead, which was given them.
   */
  knownPlaces?: KnownPlace[];
}

/**
 * Get language instruction for AI response
 * Tells Gemini to generate content in the user's preferred language
 */
export function getLanguageInstruction(language?: SupportedLanguage): string {
  if (!language || language === "en") return "";

  const instructions: Record<Exclude<SupportedLanguage, "en">, string> = {
    es: `
## IDIOMA OBLIGATORIO
DEBES responder COMPLETAMENTE en español, con la ortografía correcta: tildes y ñ incluidas.
- Nombres de actividades: usa el nombre local con traducción si es útil
- Descripciones: escritas naturalmente en español
- Consejos (tips): en español
- Resumen del viaje: en español
- Formato de hora: 24h (ej: 14:00 en lugar de 2:00 PM)
- IMPORTANTE: Mantén la estructura JSON exacta, solo cambia el contenido de texto a español`,
    it: `
## LINGUA OBBLIGATORIA
DEVI rispondere COMPLETAMENTE in italiano, con l'ortografia corretta, accenti inclusi.
- Nomi delle attività: usa il nome locale con traduzione se utile
- Descrizioni: scritte naturalmente in italiano
- Consigli (tips): in italiano
- Riepilogo del viaggio: in italiano
- Formato dell'ora: 24h (es: 14:00 invece di 2:00 PM)
- IMPORTANTE: Mantieni la struttura JSON esatta, cambia solo il contenuto testuale in italiano`,
    pt: `
## IDIOMA OBRIGATÓRIO
VOCÊ DEVE responder COMPLETAMENTE em português, com a ortografia correta, acentos incluídos.
- Nomes das atividades: use o nome local, com tradução quando for útil
- Descrições: escritas naturalmente em português
- Dicas (tips): em português
- Resumo da viagem: em português
- Formato de hora: 24h (ex: 14:00 em vez de 2:00 PM)
- IMPORTANTE: Mantenha a estrutura JSON exata, mude apenas o conteúdo de texto para português`,
  };

  return instructions[language] + "\n\n";
}

// Static output spec, part of the SHARED CHAT PREFIX (see buildStaticChatHistory).
//
// It lives in the static history, not the per-request user prompt, because
// Gemini implicit caching only engages when requests share an identical token
// prefix of >=1024 tokens (2.5 Flash) and the system prompt + ack alone is ~750
// tokens. The blocking and streaming call sites both use
// buildStaticChatHistory, so they share one cache entry.
//
// Everything here MUST stay request-independent. What the server can work out
// itself (booking links, each activity's part of the day) is not asked for:
// every token the model writes is paid for (withServerFields).
const TRIP_OUTPUT_SPEC = `## Required Output

Generate a complete day-by-day itinerary in JSON format with this exact structure:

{
  "destination": {
    "name": "City Name",
    "country": "Country",
    "description": "Brief 1-2 sentence description",
    "best_for": ["type1", "type2"],
    "weather_note": "Expected weather for travel dates"
  },
  "days": [
    {
      "day_number": 1,
      "date": "YYYY-MM-DD",
      "theme": "Day theme (e.g., Historic Center)",
      "activities": [
        {
          "start_time": "09:00",
          "duration_minutes": 120,
          "name": "Real Place Name",
          "type": "attraction",
          "description": "What to do here and why it is worth it, in about 25 words",
          "location": "Neighborhood name",
          "address": "Full street address",
          "coordinates": {
            "lat": 48.858370,
            "lng": 2.294481
          },
          "official_website": "https://www.example-museum.com",
          "estimated_cost": {
            "amount": 25,
            "currency": "USD",
            "tier": "moderate"
          },
          "tips": ["One helpful tip"],
          "booking_required": true
        }
      ]
    }
  ],
  "trip_summary": {
    "total_estimated_cost": 450,
    "currency": "USD",
    "highlights": ["Highlight 1", "Highlight 2", "Highlight 3"],
    "packing_suggestions": ["Item 1", "Item 2", "Item 3", "Item 4", "Item 5"]
  }
}

Rules:
1. Return ONLY valid JSON, no markdown or extra text
2. All dates must be in YYYY-MM-DD format starting from the trip start date given in the request
3. Match the requested travel pace as the request quantifies it, on every full day
4. Use REAL place names that exist on Google Maps
5. INCLUDE official_website for major attractions, museums, restaurants, and hotels (they almost always have websites!). Only use null for small local shops/street vendors
6. Activities should flow logically through each day
7. EVERY activity MUST have PRECISE coordinates (lat/lng with 6 decimal places, e.g., 48.858370, 2.294481) - use the EXACT location of each place, not approximate city center. This is critical for accurate map display
8. Write "booking_required": true only on an activity that must be booked ahead; leave the field out on every other activity
9. An activity's "type" says what the place is, and is one of: ${ACTIVITY_TYPES.join(", ")}. Never a travel vibe such as foodie, cultural, urban or romantic
10. Every price is per person, and every price and the trip total is in US dollars ("currency": "USD") whatever the destination: the app shows prices in the traveller's own currency
11. Every full day has lunch, and dinner in the evening, at real named places, on top of the day's sights and activities. Dinner is at the local hour, at a place that serves it then: from about 20:30 in Spain, and from about 19:30 in Italy, France, Portugal and Greece (young children: earlier, at a place open then)
12. Place every sight, museum, church and market on a day and at a time it is open, using the weekday the request gives for each day: many museums close one day a week (often Monday), churches and cathedrals limit visits around services, and markets often trade only in the morning. Start a stop no earlier than the place opens
13. Places to eat fit the request's budget tier: on a budget trip, places where locals eat (most meals about $10-30 a person); on a balanced trip, mid-priced restaurants (most meals about $20-50 a person). On a budget or balanced trip never a Michelin-starred, tasting-menu or fine-dining restaurant, unless the request asks for one or gives a special evening`;

// Shared chat prefix for BOTH trip-generation call sites (blocking +
// streaming). Byte-identical history across requests is what makes Gemini's
// implicit prefix cache hit; do not interpolate anything request-specific
// here. Dynamic content belongs in buildUserPrompt, with the most volatile
// parts (language header) at the very end.
export function buildStaticChatHistory(systemPrompt: string) {
  return [
    {
      role: "user" as const,
      parts: [{ text: `${systemPrompt}\n\n${TRIP_OUTPUT_SPEC}` }],
    },
    {
      role: "model" as const,
      parts: [
        {
          text: "Understood. I will generate travel itineraries following these rules, returning only valid JSON matching the specified schema.",
        },
      ],
    },
  ];
}

/** Who's coming, from step 1. Only ever these fixed words, never the request's text. */
const TRAVELLERS: Record<ChosenTripIntent, string> = {
  solo: "one person travelling alone. Favour places that suit one: counter seats and casual spots over long set menus, group walking tours, lively central areas in the evening. Never assume a partner or a group. Show this in what you choose, and mention it only where it helps.",
  couple: "two people travelling together. Favour places that suit two: tables for two, walks and views, evenings out. Don't assume it's a romantic trip unless the vibes say so. Show this in what you choose, and mention it only where it helps.",
  family: "a family with children. Favour what children enjoy: parks, hands-on museums, casual restaurants, shorter days with a rest after lunch, short distances between stops. Use any ages under Special Requirements. Don't plan bars or late nights as stops. Show this in what you choose, and mention it only where it helps.",
  group: "friends travelling together. Favour places that suit a group: tables for several, shared dishes, activities that are fun together. Say when a group should book ahead. Show this in what you choose, and mention it only where it helps.",
};

/** What a family's children need, by the ages it gave. Only ever these fixed words. */
const CHILDREN: Record<ChildAgeBand, string> = {
  under3:
    "under 3: keep a free stretch after lunch for a nap (about 13:30 to 15:30) and dinner by 18:30; choose places and routes that work with a stroller, and say when one has many steps or no lift.",
  "3to6": "3 to 6: a playground or a park near each long visit, museums with something to touch or try, and dinner by 19:00.",
  "7to12": "7 to 12: hands-on museums, zoos and aquariums, easy outdoor adventures; mention age or height limits where they apply.",
  teen: "teenagers: no rest after lunch and dinner at the local time; at least one active or social thing a day (a bike ride, climbing, a food market, a show or a match) and some evenings out together.",
};

/** A family that gave its children's ages: the ages, not a toddler's day for everyone, set the pace. */
const FAMILY_BY_AGE =
  "a family with children. Plan for their ages, below. Don't plan bars or late nights as stops. Show this in what you choose, and mention it only where it helps.";

function travellersLine({ tripIntent, childrenAges }: Pick<TripCreationParams, "tripIntent" | "childrenAges">): string {
  if (!tripIntent) return "";
  if (tripIntent === "family" && childrenAges?.length) {
    return `Travellers: ${FAMILY_BY_AGE} Children's ages: ${childrenAges.map((band) => CHILDREN[band]).join(" ")}`;
  }
  return `Travellers: ${TRAVELLERS[tripIntent]}`;
}

/**
 * A special trip: a honeymoon's days, and the evening of any occasion in the city whose days hold it (on a trip
 * through several, each city has its own dates). Only ever these fixed words.
 */
function occasionLine({ occasion, startDate, endDate }: Pick<TripCreationParams, "occasion" | "startDate" | "endDate">): string {
  if (!occasion) return "";
  const here = occasion.date >= startDate && occasion.date <= endDate;
  const day = `day ${tripSpanDays(startDate, occasion.date)} (${occasion.date})`;
  switch (occasion.kind) {
    case "honeymoon":
      return `Occasion: a honeymoon. Unhurried, romantic days: no early starts, time for the two of them (a garden, a long lunch, a spa or a boat), a sunset at a fine viewpoint.${here ? ` On ${day}, a special dinner at a celebrated table or one with a view, booked ahead.` : ""} Show this in what you choose.`;
    case "anniversary":
      return here
        ? `Occasion: an anniversary on ${day}. That evening, a sunset at a fine viewpoint, then dinner at a celebrated table, booked ahead. Keep the other days as you would plan them, and mention the anniversary only that evening.`
        : "";
    case "birthday":
      return here
        ? `Occasion: a birthday on ${day}. That evening, a celebration dinner somewhere memorable, booked ahead, and that day one thing they would love most on this trip. Mention the birthday only that day.`
        : "";
  }
}

/** The first day, by when they arrive. Only ever these fixed words. */
const ARRIVING: Record<Arrival, string> = {
  morning: "They arrive on day 1 in the morning: start that day from about 11:00, after the arrival, close to where they're staying.",
  afternoon:
    "They arrive on day 1 in the afternoon: plan nothing before about 15:30 that day, then a light start close to where they're staying, and dinner.",
  evening: "They arrive on day 1 in the evening: plan only dinner that day, from about 19:30, close to where they're staying.",
  night: "They arrive on day 1 late at night: plan nothing that day but the arrival and the check-in.",
};

/** The last day, by when they leave. Only ever these fixed words. */
const LEAVING: Record<Departure, string> = {
  morning: "They leave on the last day in the morning: plan only breakfast and the way to the airport or station that day, nothing after about 09:30.",
  afternoon: "They leave on the last day in the afternoon: plan that morning only, done by about 12:30 and on the way out.",
  evening: "They leave on the last day in the evening: plan that day until about 16:00, ending on the way out.",
};

/** How a ride gets there, in the arrival's words. */
const BY_RIDE: Record<NonNullable<TripCreationParams["arrivesBy"]>["mode"], string> = {
  train: "by train",
  flight: "by plane",
  bus: "by bus",
  ferry: "by ferry",
  ground: "by road",
};

/** Where each way of riding gets in, for the words that say the plan needs no stop there. */
const GETS_IN_AT: Partial<Record<NonNullable<TripCreationParams["arrivesBy"]>["mode"], string>> = {
  train: "the station",
  flight: "the airport",
  bus: "the bus station",
  ferry: "the port",
};

/**
 * A later city of a route: its first day begins when the ride from the city before gets in, and the day from half an
 * hour after it: lunch near where they arrive when that is by half past two, as late as a lunch starts
 * (lib/ai/lunches.ts). The ride is put on the day (lib/ai/transfer-legs.ts arrivalDay), so the plan gives no stop of
 * its own to it or to getting in. Only ever these fixed words.
 */
function rideInLine(destination: string, arrivesBy: NonNullable<TripCreationParams["arrivesBy"]>): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(arrivesBy.at);
  if (!m) return "";
  const start = Number(m[1]) * 60 + Number(m[2]) + 30;
  const startText = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
  const head = `They reach ${destination} on day 1 ${BY_RIDE[arrivesBy.mode] ?? "by road"} from ${arrivesBy.from}, in at about ${arrivesBy.at}:`;
  const at = GETS_IN_AT[arrivesBy.mode];
  const own = at
    ? `The ride and getting in at ${at} are already on the day: plan no stop for either.`
    : "The ride is already on the day: plan no stop for it.";
  if (start <= 14 * 60 + 30) return `${head} plan nothing that day before about ${startText}, then lunch near where they arrive, and the afternoon. ${own}`;
  if (start <= 17 * 60) return `${head} plan nothing that day before about ${startText}, then a light afternoon, and dinner. ${own}`;
  if (start <= 20 * 60 + 30) return `${head} plan only dinner that day, close to where they're staying. ${own}`;
  return `${head} plan nothing that day but the arrival and the check-in. ${own}`;
}

/**
 * A city the trip rides on from: they sleep there on its last day and leave the morning after. Planned on its own, a
 * city's last day came back as the day they go home: over after a farewell lunch, no dinner. Only ever these words.
 */
function ridesOnLine(destination: string, next: string): string {
  return `They sleep in ${destination} every night of these days and ride on to ${next} the morning after the last one: the last day is no day of leaving, so it has its afternoon, evening and dinner in ${destination} like the others. The ride on is not on these days: plan no stop for it.`;
}

/**
 * When they arrive and leave, on the trip's first and last days. On a trip through several cities each city has its
 * own dates: the arrival goes to the city that starts the trip, the leaving to the one that ends it, and each later
 * city begins when the ride from the one before gets in, the morning after a full last day in that one.
 */
function travelDaysLine({
  arrival,
  departure,
  startDate,
  endDate,
  destination,
  arrivesBy,
  ridesOnTo,
}: Pick<TripCreationParams, "arrival" | "departure" | "startDate" | "endDate" | "destination" | "arrivesBy" | "ridesOnTo">): string {
  const said = [
    arrival && arrival.date === startDate ? ARRIVING[arrival.when] : "",
    arrivesBy ? rideInLine(destination, arrivesBy) : "",
    ridesOnTo ? ridesOnLine(destination, ridesOnTo) : "",
    departure && departure.date === endDate ? LEAVING[departure.when] : "",
  ].filter(Boolean);
  return said.length > 0 ? `Travel days: ${said.join(" ")}` : "";
}

function daylightLine({ daylight }: Pick<TripCreationParams, "daylight">): string {
  if (!daylight) return "";
  const { first, last } = daylight;
  if (first.polar === "day") return "Daylight: the sun doesn't set on these dates.";
  if (first.polar === "night") return "Daylight: the sun doesn't rise on these dates.";
  const span = (a: string | null, b: string | null) => (b && b !== a ? `${a} to ${b}` : a);
  return `Daylight (local time): sunrise about ${span(first.sunrise, last.sunrise)}, sunset about ${span(first.sunset, last.sunset)}. A stop named for the sunrise or the sunset must be under way at that time; otherwise don't name it after one.`;
}

/**
 * One city's place on a trip through several (lib/ai/multi-city), so a name that fits several places (Córdoba,
 * Mérida) or a misspelled one ("Sampa" for Sapa) means the one on the route, not the best known one.
 */
function routeLine({ destination, destinations }: Pick<TripCreationParams, "destination" | "destinations">): string {
  const cities = (destinations ?? []).map((d) => d.city.trim()).filter(Boolean);
  const at = cities.findIndex((city) => city.toLowerCase() === destination.trim().toLowerCase());
  if (cities.length < 2 || at === -1) return "";
  const before = cities[at - 1];
  const after = cities[at + 1];
  const where = before && after ? `between ${before} and ${after}` : after ? `where it starts, before ${after}` : `where it ends, after ${before}`;
  return `Route: ${cities.join(" → ")}. These days are in ${destination} only: the ${destination} on this route, ${where}. A name that fits several places, or a misspelled one, means the place that fits the route.`;
}

/**
 * A second stay in a city the route comes back to: the places the first stay there holds, so this one plans others.
 * Both stays were planned at the same time and came back with the same sights.
 */
function alreadyPlannedLine({ destination, alreadyPlanned }: Pick<TripCreationParams, "destination" | "alreadyPlanned">): string {
  const names = (alreadyPlanned ?? []).map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return "";
  return `An earlier stay in ${destination} on this trip already has: ${names.join(", ")}. These days are another stay there: plan other places, none of these.`;
}

/** Where they're staying, so each day starts near it and ends a short ride from it. */
function stayLine({ stay }: Pick<TripCreationParams, "stay">): string {
  if (!stay) return "";
  const at = stay.coordinates ? ` (${stay.coordinates.lat.toFixed(4)}, ${stay.coordinates.lng.toFixed(4)})` : "";
  return `Staying at: ${stay.name}${at}. Start each day near it and end each day a short ride from it: each day's first and last stops are close to it. The stay itself is never a stop.`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Each day's weekday, so a place shut on one day of the week stays off that day. */
function daysLine(startDate: string, duration: number): string {
  const days: string[] = [];
  for (let i = 0; i < duration; i++) {
    const date = addIsoDays(startDate, i);
    if (!date) return "";
    days.push(`Day ${i + 1} ${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${date}`);
  }
  return days.length ? `Days: ${days.join(", ")}` : "";
}

function buildUserPrompt(params: TripCreationParams, options?: BuildPromptOptions): string {
  const totalDuration = tripSpanDays(params.startDate, params.endDate);

  const duration = totalDuration;

  // Build vibe section with weighted influence
  const vibeLabels: Record<TripVibe, string> = {
    adventure: "Adventure Seeker - outdoor activities, hiking, adrenaline",
    cultural: "Cultural Explorer - museums, heritage, local traditions",
    foodie: "Foodie Journey - food markets, local cuisine, restaurants",
    wellness: "Wellness Escape - spa, yoga, peaceful retreats",
    romantic: "Romantic Getaway - intimate experiences, sunset views",
    urban: "Urban Discovery - city life, nightlife, architecture",
    nature: "Nature Immersion - wildlife, parks, wilderness",
    offbeat: "Off the Beaten Path - hidden gems, non-touristy spots",
    wonderland: "Wonderland Adventure - quirky, whimsical, surreal spots",
    "movie-magic": "Movie Magic - film locations, cinematic experiences",
    fairytale: "Fairytale Escape - castles, enchanted forests, storybook villages",
    retro: "Retro Time Travel - vintage cafes, historic districts, nostalgia",
  };

  // What the place is known for stays whatever the vibes: a "nature" trip to Agra still sees the Taj Mahal, and a week
  // at a beach town has its sea when the season suits it. A trip led by hidden gems is the exception.
  const signatureLine =
    params.vibes?.[0] === "offbeat"
      ? ""
      : `The vibes shape the trip around what ${params.destination} is known for, never instead of it: include its signature sights, the one or two places nearly every visitor comes to see (as the Taj Mahal is in Agra, or the Acropolis in Athens), each on a sensible day, unless the traveller asked to skip them. Where people come to ${params.destination} mostly for its beaches and sea (a beach town, an island), that is what it is known for too: on most full days of a stay of three days or more, give a morning or an afternoon to it whatever the vibes (a beach, a swim or snorkel, a boat, or its best-known day out by the sea) and fit the vibes around it; but not when the trip's dates fall in a season when the sea there is too cold or rough for it. The vibes choose everything else.
`;
  const vibeSection = params.vibes && params.vibes.length > 0
    ? `## Travel Vibes (${params.vibes.length} selected - PRIORITIZE THESE)
${params.vibes.map((v, i) => {
  const influence = i === 0 ? "50% Primary" : i === 1 ? "30% Secondary" : "20% Accent";
  return `- ${influence}: ${vibeLabels[v] || v}`;
}).join("\n")}

IMPORTANT: Blend these vibes throughout the itinerary. For fantasy vibes (wonderland, movie-magic, fairytale, retro), seek out unusual, photogenic, and story-worthy locations that match that aesthetic.
${signatureLine}`
    : "";

  // Backpacker Mode: when the traveller picked it in the wizard, inject a
  // strong directive so Gemini optimises the entire itinerary for the
  // budget / multi-city / social demographic — not just the budget tier.
  // The trips have to *look* like backpacker plans (hostels, walking tours,
  // public transit, social food spots).
  const travelStyleSection = params.travelStyle === "backpacker"
    ? `## Travel Style: BACKPACKER MODE
This traveller is a budget-conscious backpacker. Optimise the itinerary accordingly:

- **Accommodation**: Recommend hostels and budget guesthouses, not hotels. Mention specific neighbourhoods known for hostel density (e.g. Bairro Alto in Lisbon, Khao San in Bangkok). Avoid luxury or boutique accommodation suggestions.
- **Activities**: Favour free walking tours, public museums on free days, viewpoints, markets, beaches, parks. Skip expensive guided tours and curated experiences unless they're a genuine highlight.
- **Food**: Recommend street food, markets, local cafeterias, hostel-kitchen-friendly grocery options. One "splurge" meal at most, ideally local and not touristy.
- **Transit**: Default to walking, public transit, intercity buses (FlixBus, BlaBlaCar). Avoid taxis unless safety / late-night. Mention specific transit cards or passes worth getting.
- **Social**: Include at least one explicitly social-friendly activity per day (pub crawl, walking tour, language exchange, market, hostel-organised event). Backpackers want to meet people.
- **Multi-city friendly**: If the trip is 5+ days, consider whether splitting between 2 cities would serve them better. Mention the transit option if so.
- **Time of day**: Backpackers often arrive late after long bus/train rides; early activities on arrival days should be optional, not core.

The traveller specifically wants the backpacker experience. Do NOT default to mid-range tourist plans.
`
    : "";

  // Build seasonal context section
  const seasonalSection = params.seasonalContext
    ? `## Seasonal Context
- Season: ${params.seasonalContext.season}
- Expected Weather: ${params.seasonalContext.weather}
- Temperature: ${params.seasonalContext.avgTemp.min}°C to ${params.seasonalContext.avgTemp.max}°C
- Crowd Level: ${params.seasonalContext.crowdLevel}
${params.seasonalContext.holidays.length > 0 ? `- Holidays/Events: ${params.seasonalContext.holidays.join(", ")}` : ""}

Consider these seasonal factors when selecting activities and timing. Include seasonal-specific experiences if relevant.
`
    : "";

  // Language instruction for non-English responses
  const languageSection = getLanguageInstruction(options?.language);

  // Anchored-trip constraints: deterministic brief from lib/ai/anchors-core —
  // fixed commitments + where this stretch must start and end. Placed late in
  // the prompt (near the other per-trip values) so the cache-friendly head of
  // the request stays untouched.
  const anchorSection = options?.anchorBrief
    ? `## Fixed Commitments (plan around these — they are non-negotiable)
${options.anchorBrief}

`
    : "";

  const part = options?.part;
  const paceLine = paceBudgetPromptClause(params.pace);
  const partSection = part
    ? `## This Request: Days ${part.from}–${part.to} of ${duration}
The trip is written in parts at the same time. Write ONLY days ${part.from} to ${part.to}: the "days" array holds exactly those days, numbered ${part.from} to ${part.to}, dated ${addIsoDays(params.startDate, part.from - 1)} to ${addIsoDays(params.startDate, part.to - 1)}.
${
  part.from === 1
    ? 'Fill "destination" and "trip_summary" for the whole trip.'
    : 'Another part fills the trip-level fields: give "destination" only its name and country, and leave "trip_summary" out.'
}

The whole trip, day by day (theme, area, the places it is built around, where it has lunch and dinner):
${part.outline.map((d) => `- Day ${d.day_number}: ${d.theme} (${d.area}): ${[d.places.join("; "), d.lunch ? `lunch at ${d.lunch}` : "", d.dinner ? `dinner at ${d.dinner}` : ""].filter(Boolean).join("; ")}`).join("\n")}

Build each of your days around its own places, at the pace asked for above, with lunch and dinner where the day has them. Never use a place or a restaurant listed for another day.

`
    : "";

  // A place travellers kept that is now shut for the whole trip (lib/ai/long-closures) is not offered again.
  const shut = closuresFor(params);
  const knownPlaces = part ? [] : (options?.knownPlaces ?? []).filter((p) => !isClosedPlace(p.name, shut));
  const knownSection = knownPlaces.length
    ? `
## Places Travellers Kept Here
Travellers on trips like this one kept these places in their plans. Build the days from them first${params.mustDos?.length ? ", after the must-dos" : ""}: use the ones that suit this trip's vibes, budget, pace, season and requirements, each at most once and named exactly as listed, then add other real places to complete the days.
${knownPlaces.map((p) => `- ${p.name} (${p.type})`).join("\n")}
`
    : "";

  const travellers = travellersLine(params);
  const occasion = occasionLine(params);
  const travelDays = travelDaysLine(params);
  const altitude = altitudeLine(params);
  const daylight = daylightLine(params);
  // What is on there on these dates (lib/ai/whats-on.ts), one line each.
  const whatsOnLines = (params.whatsOn ?? []).map((line) => `- ${line}\n`).join("");
  const stay = stayLine(params);
  const route = routeLine(params);
  const planned = alreadyPlannedLine(params);
  const closed = longClosuresLine(params);
  const days = daysLine(params.startDate, duration);
  // One city of a trip through several (lib/ai/multi-city): the must-dos are the
  // whole trip's, and the other cities have their own days.
  const otherCities = (params.destinations ?? [])
    .map((d) => d.city.trim())
    .filter((c) => c && c.toLowerCase() !== params.destination.trim().toLowerCase());
  const others = otherCities.length > 1 ? `${otherCities.slice(0, -1).join(", ")} and ${otherCities.at(-1)}` : otherCities[0];
  const mustDosSection = !params.mustDos?.length
    ? ""
    : others
      ? `
## Traveller Must-Dos (for the whole trip)
This plan covers ${params.destination}, one city of a trip that also visits ${others}, which ${otherCities.length > 1 ? "get their" : "gets its"} own days. The traveller listed these by name for the whole trip: include each one that is in or near ${params.destination} as an activity on a sensible day (right area, right time slot, realistic duration), using the real place/dish/experience they named (a misspelled or partial name means the most likely real place). Leave out the ones in or near ${others}: never put a place of ${others} on a day here.
${params.mustDos.map((m) => `- ${m}`).join("\n")}
`
      : `
## Traveller Must-Dos (explicitly requested — schedule every one)
The traveller listed these by name. Include EACH as an activity on a sensible day (right area of the city, right time slot, realistic duration). Use the real place/dish/experience they named (a misspelled or partial name means the most likely real place) — never substitute a look-alike. If one is genuinely impossible for these dates or this destination, omit it rather than faking it.
${params.mustDos.map((m) => `- ${m}`).join("\n")}
`;

  // Language header intentionally at the END (see tail of this template):
  // it is the most cache-hostile token span (varies per locale), and the
  // shared-prefix cache only covers the identical head of the request.
  return `Plan a ${duration}-day trip to ${params.destination}.

## Travel Details
- Dates: ${params.startDate} to ${params.endDate}
${days ? `- ${days}\n` : ""}${route ? `- ${route}\n` : ""}${planned ? `- ${planned}\n` : ""}- Duration: ${duration} days
- Budget Tier: ${params.budgetTier}
- Travel Pace: ${params.pace} — ${paceLine}
${travellers ? `- ${travellers}\n` : ""}${occasion ? `- ${occasion}\n` : ""}${travelDays ? `- ${travelDays}\n` : ""}${altitude ? `- ${altitude}\n` : ""}${daylight ? `- ${daylight}\n` : ""}${whatsOnLines}${stay ? `- ${stay}\n` : ""}${closed ? `- ${closed}\n` : ""}
${travelStyleSection}${vibeSection}${seasonalSection}## Traveler Preferences
- Interests: ${params.interests.length > 0 ? params.interests.join(", ") : "general sightseeing"}
${params.requirements ? `- Special Requirements: ${params.requirements}` : ""}
${
  // A part follows the outline, which already put each must-do on one day.
  part ? "" : mustDosSection
}${knownSection}${buildProfilePreferencesSection(params.profilePreferences)}${buildSchedulingPreferencesSection(params.profilePreferences)}

${anchorSection}${partSection}Generate the itinerary now, following the system rules and the Required Output schema exactly.${languageSection}`;
}

export {
  ARRIVING,
  DIET_LABELS,
  LEAVING,
  alreadyPlannedLine,
  buildProfilePreferencesSection,
  buildSchedulingPreferencesSection,
  buildUserPrompt,
  daylightLine,
  occasionLine,
  routeLine,
  stayLine,
  travelDaysLine,
  travellersLine,
};
export type { BuildPromptOptions };
