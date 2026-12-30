import { commonsFiles, isUsableView, searchPhotos, servedPhotoUrls, wiki, WIKIDATA_API, type CommonsFile } from "@/lib/images/wikimedia";

/**
 * An activity's photo from Wikimedia Commons, when Wikidata knows the place: an
 * item with an image, near the activity, that has the activity's name in some
 * language. A wrong photo is worse than none, so the name must match closely
 * and the item must not be another kind of thing (the square's hotel, the
 * shrine's station).
 */

export interface LandmarkQuery {
  /** The names the place goes by: Google's, the activity's. */
  names: string[];
  lat: number;
  lng: number;
  /** A meal or a drink: the later parts of its name say where it is ("Afuri Ramen (Harajuku)"). */
  meal?: boolean;
  /** Where the trip goes: an item's name can add it ("Royal Palace of Madrid" for "Royal Palace"). */
  destination?: string;
}

const RADIUS_M = 1500;
/** Stored widths: cards show the first, the activity sheet the second. */
export const LANDMARK_WIDTHS = [500, 960];
// Wider than the largest stored width, so Commons scales every copy down.
const MIN_WIDTH = 1000;
// A square view crops well into a card; one taller than wide doesn't.
const SQUARE = 1;
// The photo the place's Wikipedia articles lead with, in these wikis' order.
const LEAD_WIKIS = ["en", "de", "fr", "es", "it", "pt"];
// Where those are all taller than wide or too small: the item's own image,
// then its panoramic, night, aerial and interior views.
const IMAGE_PROPERTIES = ["P18", "P4291", "P3451", "P8592", "P5775"];
// A collage of several views crops into none of them.
const COLLAGE = /\b(?:(?:photo|foto)?montage|montaje|montagem|montaggio|collage)\b/i;
// Of a wider panorama, a card shows a thin strip blown up.
const WIDEST = 2.5;
const usable = (f: CommonsFile) => isUsableView(f, MIN_WIDTH, SQUARE) && f.width / f.height <= WIDEST && !COLLAGE.test(f.name.replace(/_/g, " "));
// Two places in one name, in the plans' languages: "Roman Forum and Palatine Hill".
const JOINED = /\s+(?:and|y|e|ed|et|und)\s+/i;
const LANGUAGES = "en|mul|fr|es|it|pt|de|ca|nl|ja|el|hu|cs|pl|tr|id|ko|zh";
// Instances of these are not sights: stops and stations, airports, hotels, companies.
const NOT_A_SIGHT = new Set(["Q953806", "Q2175765", "Q928830", "Q55488", "Q1248784", "Q644371", "Q27686", "Q783794", "Q4830453", "Q6881511", "Q891723"]);

const STOP = new Set(
  "the of and a an at in on to by de du des la le les l d el los las il lo gli di da do dos das del della delle dei al y e et und der die das van von"
    .split(" "),
);
// What an activity name says besides the place, in the plans' languages: "Lunch at Katz's Delicatessen",
// "Visita al Colosseo", "Paseo por el Retiro". The word after the verb must be whole: "Visit Tokyo Tower" keeps "Tokyo".
const ACTIVITY_WORDS =
  /^((romantic|farewell|welcome|quick|late|early|relaxing|guided|self-guided)\s+)*(visit|explore|discover|see|walk|stroll|wander|hike|tour|lunch|dinner|breakfast|brunch|drinks|coffee|picnic|sunset|sunrise|evening|morning|afternoon|day trip|shopping|visita|passeggiata|esplorazione|escursione|giro|tramonto|pranzo|cena|colazione|aperitivo|paseo|recorrido|excursi[oó]n|caminata|atardecer|almuerzo|desayuno|passeio|caminhada|excurs[aã]o|almo[cç]o|jantar|p[oô]r do sol)\s+((at|to|in|on|around|through|along|across|up|into|inside|under|past|of|the|from|over|a|al|alla|allo|ai|ad|ao|aos|à|às|nel|nella|nello|nei|sul|sulla|sullo|sui|del|della|dello|dei|di|da|dal|dalla|lungo|per|en|por|de|el|la|los|las|em|no|na|nos|nas|pelo|pela|do|dos|das)\s+)?/i;

// Words for a kind of place, in the languages place names come in, folded to
// one word per kind so "Museu Picasso" and "Picasso Museum" agree.
const KIND_WORDS: Record<string, string[]> = {
  museum: ["museum", "museo", "museu", "musee", "muzeum"],
  gallery: ["gallery", "galleria", "galeria", "galerie", "pinacoteca", "pinakothek"],
  park: ["park", "parque", "parc", "parco"],
  garden: ["garden", "jardin", "jardim", "giardino", "garten", "gyoen"],
  temple: ["temple", "templo", "tempio", "pura", "wat"],
  shrine: ["shrine", "jinja", "jingu", "santuario", "sanctuaire"],
  church: ["church", "iglesia", "chiesa", "eglise", "igreja", "kirche", "esglesia", "kerk"],
  cathedral: ["cathedral", "catedral", "cattedrale", "kathedrale", "duomo"],
  basilica: ["basilica", "basilique", "basilika"],
  chapel: ["chapel", "capilla", "cappella", "chapelle", "kapelle", "capela"],
  mosque: ["mosque", "mezquita", "moschea", "mosquee", "camii", "masjid"],
  monastery: ["monastery", "monasterio", "mosteiro", "monastero", "kloster", "abbey", "abadia", "abbazia", "abbaye", "convent", "convento"],
  market: ["market", "mercado", "mercato", "marche", "mercat", "markt", "bazaar", "bazar", "ichiba", "shopping"],
  palace: ["palace", "palacio", "palazzo", "palais", "palau", "palast"],
  castle: ["castle", "castillo", "castello", "chateau", "castelo", "schloss", "burg"],
  fortress: ["fortress", "fortaleza", "fortezza", "forteresse", "fort", "citadel", "alcazaba"],
  tower: ["tower", "torre", "tour", "turm"],
  bridge: ["bridge", "puente", "ponte", "pont", "brucke"],
  square: ["square", "plaza", "piazza", "praca", "placa", "platz", "plein", "namesti"],
  street: ["street", "calle", "rua", "rue", "carrer", "strasse", "avenue", "avenida", "boulevard", "road", "lane", "alley", "dori", "promenade", "paseo", "passeig"],
  beach: ["beach", "playa", "praia", "spiaggia", "plage", "strand"],
  lake: ["lake", "lago", "lac"],
  mountain: ["mount", "mountain", "monte", "mont", "berg"],
  viewpoint: ["viewpoint", "mirador", "miradouro", "belvedere", "lookout", "observatory", "observation", "deck"],
  quarter: ["quarter", "district", "barrio", "bairro", "quartier", "quartiere", "neighborhood", "neighbourhood"],
  fountain: ["fountain", "fuente", "fontana", "fontaine", "brunnen", "font"],
  theatre: ["theatre", "theater", "teatro", "opera"],
  amphitheatre: ["amphitheatre", "amphitheater", "anfiteatro", "amphitheatrum"],
  stadium: ["stadium", "estadio", "stadio", "stade", "stadion"],
  baths: ["bath", "terme", "terma", "therme", "thermae"],
  cemetery: ["cemetery", "cementerio", "cimitero", "cemiterio", "cimetiere", "friedhof"],
  library: ["library", "biblioteca", "bibliotheque", "bibliothek"],
  synagogue: ["synagogue", "sinagoga", "synagoge"],
  gate: ["gate", "puerta", "porta", "porte"],
  wall: ["wall", "muralla", "mura", "muralha", "muraille"],
  island: ["island", "isla", "isola", "ilha"],
  house: ["house", "casa", "maison", "haus"],
  hall: ["hall"],
  restaurant: ["restaurant", "restaurante", "ristorante", "trattoria", "osteria", "taverna", "tavern", "bistro", "brasserie", "cafe", "bar", "pizzeria"],
};
const KIND = new Map(Object.entries(KIND_WORDS).flatMap(([kind, words]) => words.map((w) => [w, kind] as const)));
export const isKind = (t: string) => t in KIND_WORDS;
/** Whether words name a place: one that is no kind of place, or two kinds together ("Tower Bridge"). */
const namesAPlace = (tokens: string[]) => tokens.some((t) => !isKind(t)) || new Set(tokens).size > 1;
// In a photo's title, these say it shows a thing there rather than the place, in the languages Commons files are named in.
const NOT_THE_PLACE = new Set(
  "sign signboard signpost fingerpost panel panneau cartel cartello placa schild board ticket menu model maquette toilet interior inside selfie wedding altar autel altare detail".split(" "),
);
// On the item's name only, or a photo's title, these make it another thing than the activity ("Hyde Park station").
const OTHER_THING = new Set(
  "hotel hostel apartment suite station estacion stazione gare bahnhof airport aeropuerto aeroporto aeroport terminal metro subway stop memorial statue relief plaque grave tomb bust sculpture painting company corporation".split(" "),
);

/** A name as comparable words: accents, punctuation, plurals and small words out; kinds of place folded. */
export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((t) => t && !STOP.has(t))
    .map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t))
    .map((t) => KIND.get(t) ?? t);
}

/** An activity's name without what it says besides the place: "Lunch at". */
export const bareName = (name: string) => name.replace(ACTIVITY_WORDS, "");

/**
 * The ways an activity can name its place: whole, without "Lunch at", and its
 * parts ("A | B", "A (B)"). A meal's later parts name where it is ("Afuri
 * Ramen (Harajuku)"), so a meal keeps its first part only.
 */
export function nameVariants(names: string[], meal = false): string[] {
  const out: string[] = [];
  for (const name of names) {
    const bare = bareName(name);
    // A part that is only kinds of place ("Restaurant") names nothing.
    const parts = bare.split(/\s+[|–—-]\s+|\s*\|\s*|\s*&\s*|[()]/).filter((p) => nameTokens(p).some((t) => !isKind(t)));
    // Two sights joined by "and" are each a way to name the place. Not a
    // meal's ("Salt and Pepper" is one restaurant), and not a name of two
    // words ("Fortnum and Mason" is one shop).
    const joined = !meal && nameTokens(bare).length >= 3 ? bare.split(JOINED).filter((p) => nameTokens(p).some((t) => !isKind(t))) : [];
    for (const n of [name, bare, ...(meal ? parts.slice(0, 1) : parts), ...(joined.length > 1 ? joined : [])]) {
      const v = n.trim();
      if (v && !out.includes(v) && namesAPlace(nameTokens(v))) out.push(v);
    }
  }
  return out;
}

/**
 * How well an item's name matches the activity's: 0 when it may be another
 * place, up to 2 for the same words. Most of the activity's words must be in
 * the item's name, and any other word on the item's must be a kind of place
 * of the same kind ("Yanaka Ginza Shopping Street" for "Yanaka Ginza", but not
 * "Times Square Ball" for "Times Square").
 */
export function nameMatch(activity: string[], item: string[]): number {
  const a = new Set(activity);
  const b = new Set(item);
  if (!a.size || !b.size) return 0;
  if ([...b].some((t) => OTHER_THING.has(t) && !a.has(t))) return 0;
  if (activity.join("") === item.join("")) return 2;
  const common = [...a].filter((t) => b.has(t)).length;
  const aCover = common / a.size;
  const bCover = common / b.size;
  if (aCover < 0.66) return 0;
  const kindsA = [...a].filter(isKind);
  const kindsB = [...b].filter(isKind);
  if (kindsA.length && kindsB.length && !kindsA.some((k) => b.has(k))) return 0;
  // A kind on the item's name that the activity's lacks makes it the place
  // next door: the bridge's museum, or, while one of the activity's words is
  // still unmatched, the theatre beside an "Ancient Odeon" (a kind this list
  // doesn't know).
  if (kindsB.some((k) => !a.has(k)) && (kindsA.length > 0 || common < a.size)) return 0;
  if (bCover < 0.75 && [...b].some((t) => !a.has(t) && !isKind(t))) return 0;
  return aCover + bCover;
}

/**
 * The place a Google name names: what comes after a "|" says where it is or
 * what it offers ("Tablao Flamenco Cordobes | Barcelona"). A " - " part can be
 * the same name in another language ("Akvariet i Bergen - The National
 * Aquarium"), so it stays.
 */
export function placeName(name: string): string {
  return name.split(/\s*\|\s*/).find((p) => namesAPlace(nameTokens(p)))?.trim() ?? name;
}

/**
 * Whether two names can be the same place: a word in common, spelled alike or
 * not. Google's name for an activity is only lent when it agrees with the
 * activity's.
 */
export function namesAgree(a: string, b: string): boolean {
  const tokens = (n: string) => nameTokens(n.replace(ACTIVITY_WORDS, "")).filter((t) => t.length > 2);
  const own = (t: string[]) => t.filter((w) => !isKind(w));
  let [ta, tb] = [tokens(a), tokens(b)];
  // Kinds of place count only when a name has nothing else ("Castle District").
  if (own(ta).length && own(tb).length) [ta, tb] = [own(ta), own(tb)];
  return ta.some((x) => tb.some((y) => wordsAlike(x, y)));
}

/** The same word, or two starting alike or a letter apart: "Colosseo" and "Colosseum", "Jemaa" and "Djemaa". */
function wordsAlike(x: string, y: string): boolean {
  if (x === y) return true;
  if (x.length < 4 || y.length < 4) return false;
  if (x.slice(0, 4) === y.slice(0, 4)) return true;
  if (x.length < 5 || y.length < 5 || Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  while (x[i] === y[i]) i++;
  return x.slice(i + 1) === y.slice(i + 1) || x.slice(i + 1) === y.slice(i) || x.slice(i) === y.slice(i + 1);
}

/** Metres between two points. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const x = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(x));
}

interface Labelled {
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  /** Its Wikipedia articles, by site. */
  sitelinks?: Record<string, { title?: string }>;
}

interface Snak {
  mainsnak?: { datavalue?: { value?: unknown } };
}

/**
 * An item's best match among the activity's names; a label beats an alias, and an article's title is a label too: the
 * item of Kraków's Cloth Hall is labelled "Sukiennice" and its article "Kraków Cloth Hall". A
 * label's part after a comma says where it is ("Riverside Market, Christchurch"),
 * so its first part counts too, and so does a name without the trip's destination.
 */
export function itemMatch(variants: string[], item: Labelled, destination = ""): number {
  const city = new Set(nameTokens(destination).filter((t) => !isKind(t)));
  const match = (v: string[], name: string) => {
    const words = nameTokens(name);
    const rest = words.filter((t) => !city.has(t));
    // A shade below the name as written: "Royal Palace" itself comes first.
    return Math.max(nameMatch(v, words), nameMatch(v, rest) - 0.02);
  };
  const titles = Object.values(item.sitelinks ?? {}).flatMap((s) => (s.title ? [s.title] : []));
  const labels = [...Object.values(item.labels ?? {}).map((l) => l.value), ...titles].flatMap((l) => (l.includes(",") ? [l, l.split(",")[0]] : [l]));
  const aliases = Object.values(item.aliases ?? {}).flat().map((a) => a.value);
  let best = 0;
  for (const v of variants.map(nameTokens)) {
    for (const l of labels) best = Math.max(best, match(v, l));
    for (const al of aliases) best = Math.max(best, match(v, al) - 0.01);
  }
  return best;
}

async function searchItems(text: string, q: LandmarkQuery, signal: AbortSignal, near: boolean): Promise<string[]> {
  const d = (await wiki(
    WIKIDATA_API,
    {
      action: "query",
      list: "search",
      srnamespace: 0,
      srlimit: 20,
      // The radius must be whole metres: a decimal one silently drops the filter.
      srsearch: near ? `${text} haswbstatement:P18 nearcoord:${RADIUS_M}m,${q.lat.toFixed(5)},${q.lng.toFixed(5)}` : `${text} haswbstatement:P18`,
    },
    signal,
  )) as { query?: { search?: { title: string }[] } };
  return (d.query?.search ?? []).map((s) => s.title);
}

type Entity = Labelled & { claims?: Record<string, Snak[]> };

async function entities(ids: string[], props: string, signal: AbortSignal): Promise<Record<string, Entity>> {
  if (!ids.length) return {};
  const d = (await wiki(WIKIDATA_API, { action: "wbgetentities", ids: ids.join("|"), props, languages: LANGUAGES, sitefilter: LEAD_WIKIS.map((l) => `${l}wiki`).join("|") }, signal)) as {
    entities?: Record<string, Entity>;
  };
  return d.entities ?? {};
}

/** The lead photos of the item's articles in these Wikipedias, in order; an article that can't be read is skipped. */
async function leadPhotoNames(langs: string[], sitelinks: Record<string, { title?: string }>, signal: AbortSignal): Promise<string[]> {
  const names = await Promise.all(
    langs.map(async (lang) => {
      const title = sitelinks[`${lang}wiki`]?.title;
      if (!title) return null;
      try {
        const d = (await wiki(
          `https://${lang}.wikipedia.org/w/api.php`,
          { action: "query", prop: "pageimages", piprop: "name", pilicense: "free", titles: title },
          signal,
        )) as { query?: { pages?: { pageimage?: string }[] } };
        return d.query?.pages?.[0]?.pageimage ?? null;
      } catch {
        return null;
      }
    }),
  );
  return names.filter((n): n is string => !!n);
}

// Museums and art galleries: a photo from inside one can be of a work somebody else holds the rights to.
const SHOWS_WORKS = new Set(["Q33506", "Q207694", "Q1007870"]);
// How many words a photo's title may say before the place's name ("Kyoto Japan"), and besides it in all.
const MOST_BEFORE = 2;
const MOST_BESIDES = 4;
/** A photo's title as its parts ("Kyoto", "Kiyomizu-dera 2016"), each in comparable words, numbers left out. */
const titleParts = (f: CommonsFile) =>
  f.name
    .replace(/\.\w+$/, "")
    .replace(/_/g, " ")
    .split(/\s*[,;:()[\]]\s*|\s+[-–—]+\s+/)
    .map((part) => nameTokens(part).filter((w) => !/\d/.test(w)))
    .filter((words) => words.length);

/**
 * A photo that shows the item, says Commons, and has its whole name, or the activity's, in the title; else null. A title
 * that also names another kind of place is of that one: "Puente de la Torre, Londres" is the bridge by the Tower of
 * London. The title must start with the name, after a city at most ("Apple Iconsiam" is a shop there). The first of the
 * photos the reviewers there call quality images is taken; then, of the others that show it and of those filed under it,
 * the one that says least else: many more words mean a detail, or another place of that name. A museum has only the
 * reviewed ones. A reviewed one with another title ("Pink swanboat, Ueno Park") is for a place that has no better.
 */
async function photoShowing(id: string, item: Labelled, claims: NonNullable<Entity["claims"]>, variants: string[], signal: AbortSignal): Promise<CommonsFile | null> {
  const names = [...variants, ...Object.values(item.labels ?? {}).map((l) => l.value)].map(nameTokens).filter(namesAPlace);
  const shows = `haswbstatement:P180=${id}`;
  const named = (f: CommonsFile) => {
    const title = titleParts(f).flat();
    return names.some((words) => words.every((w) => title.includes(w)) && title.every((w) => words.includes(w) || !isKind(w)));
  };
  const values = (property: string) => (claims[property] ?? []).map((c) => c.mainsnak?.datavalue?.value);
  const showsWorks = names.flat().some((w) => w === "museum" || w === "gallery") || values("P31").some((v) => SHOWS_WORKS.has((v as { id?: string } | undefined)?.id ?? ""));
  const category = values("P373").find((v) => typeof v === "string");
  const wordsBesides = (f: CommonsFile) => {
    const parts = titleParts(f);
    const title = parts.flat();
    const own = names.flat();
    if (!named(f) || title.some((w) => NOT_THE_PLACE.has(w) || (OTHER_THING.has(w) && !own.includes(w)))) return Infinity;
    const besides = names.flatMap((words) => {
      const at = parts.findIndex((part) => words.includes(part[0]) && words.every((w) => part.includes(w)));
      return at < 0 || parts.slice(0, at).flat().length > MOST_BEFORE ? [] : [new Set(title.filter((w) => !words.includes(w))).size];
    });
    return Math.min(...besides);
  };
  const reviewed = (await searchPhotos(`${shows} haswbstatement:P6731=Q63348069`, 50, signal)).filter((f) => usable(f) && named(f));
  const rated = reviewed.find((f) => wordsBesides(f) < Infinity);
  if (rated) return rated;
  for (const search of showsWorks ? [] : [shows, ...(category ? [`incategory:"${category.replace(/"/g, "")}"`] : [])]) {
    const photos = (await searchPhotos(search, 50, signal)).filter(usable).map((f) => ({ f, besides: wordsBesides(f) }));
    const best = photos.sort((a, b) => a.besides - b.besides)[0];
    if (best && best.besides <= MOST_BESIDES) return best.f;
  }
  return reviewed[0] ?? null;
}

/** The Commons photo of the place the activity names, or null when Wikidata has no usable one. */
export async function findLandmarkPhoto(q: LandmarkQuery, signal: AbortSignal): Promise<CommonsFile | null> {
  const variants = nameVariants(q.names, q.meal);
  if (!variants.length) return null;
  // All of the name's words first; for a sight, any of them when that finds
  // nothing named alike. A meal stops there: Wikidata knows few restaurants,
  // and its searches are the ones it turns away when they come too fast.
  let ranked: { id: string; score: number }[] = [];
  let items: Record<string, Entity> = {};
  // Then, for a sight, all of its words anywhere: Wikidata's map search leaves
  // some places out (Ponte Vecchio), and an item's own coordinates still decide
  // below, among more of the places that share the name.
  let tries = 2;
  for (const pass of q.meal ? (["all"] as const) : (["all", "any", "anywhere"] as const)) {
    const any = pass === "any";
    const ids = new Set<string>();
    for (const v of variants.slice(0, 2)) {
      const words = v.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter((w) => w.length > 1 && !STOP.has(w.toLowerCase()));
      if (!words.length || (any && words.length < 2)) continue;
      for (const id of await searchItems(words.join(any ? " OR " : " "), q, signal, pass !== "anywhere")) ids.add(id);
    }
    items = await entities([...ids].slice(0, 20), "labels|aliases|sitelinks", signal);
    ranked = Object.entries(items)
      .map(([id, item]) => ({ id, score: itemMatch(variants, item, q.destination) }))
      .filter((r) => r.score > 0)
      .sort((x, y) => y.score - x.score);
    if (ranked.length) {
      tries = pass === "anywhere" ? 5 : 2;
      break;
    }
  }
  // The best-named item near the activity that is a sight; nothing else is the place.
  for (const { id, score } of ranked.slice(0, tries)) {
    if (score < ranked[0].score) break;
    const entity = (await entities([id], "claims|sitelinks", signal))[id];
    const claims = entity?.claims ?? {};
    const at = claims.P625?.[0]?.mainsnak?.datavalue?.value as { latitude?: number; longitude?: number } | undefined;
    if (typeof at?.latitude !== "number" || typeof at.longitude !== "number") continue;
    if (distanceM(q.lat, q.lng, at.latitude, at.longitude) > RADIUS_M) continue;
    const kinds = (claims.P31 ?? []).map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id);
    if (kinds.some((k) => k && NOT_A_SIGHT.has(k))) continue;
    // A meal is never the town or district it is in, which has a population,
    // unless that place is all it names ("Dinner in Trastevere"): "Ciudad
    // Condal" is also Barcelona, whose photo is the Sagrada Família.
    if (q.meal && claims.P1082?.length && score < 2) continue;
    // The photo its Wikipedia articles lead with: their editors' pick of the
    // place, where its own image can be a painting, an old print or a view
    // from inside. The English one first: most places need no other.
    const sitelinks = entity?.sitelinks ?? {};
    const [first, ...others] = LEAD_WIKIS;
    const lead = (await commonsFiles(await leadPhotoNames([first], sitelinks, signal), signal)).find(usable);
    if (lead) return lead;
    // Then the other articles', and, where those are all taller than wide or
    // too small (a tower, a museum's entrance), its own.
    const own = IMAGE_PROPERTIES.flatMap((p) => (claims[p] ?? []).map((c) => c.mainsnak?.datavalue?.value)).filter(
      (n): n is string => typeof n === "string",
    );
    const names = [...(await leadPhotoNames(others, sitelinks, signal)), ...[...new Set(own)].slice(0, 8)];
    const photo = (await commonsFiles([...new Set(names)], signal)).find(usable);
    return photo ?? photoShowing(id, items[id] ?? {}, claims, variants, signal);
  }
  return null;
}

/** Finds the activity's photo; the served URL (card width, credit attached), or null. */
export async function buildLandmarkPhoto(q: LandmarkQuery, signal: AbortSignal): Promise<string | null> {
  const photo = await findLandmarkPhoto(q, signal);
  return photo ? servedPhotoUrls(photo, LANDMARK_WIDTHS)[0] : null;
}
