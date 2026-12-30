/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommonsFile } from "./wikimedia";

/**
 * An activity's Wikimedia photo is the photo of the Wikidata item that is the
 * same place: named alike, near the activity, and a sight rather than its
 * hotel, its station or a rose named after it. A wrong photo is worse than
 * none, so anything uncertain finds nothing.
 */

type Item = {
  labels: string[];
  aliases?: string[];
  at?: [number, number];
  kinds?: string[];
  people?: number;
  images?: Record<string, string[]>;
  /** Its Wikipedia articles' titles, by site ("enwiki"). */
  wikis?: Record<string, string>;
};
let items: Record<string, Item>;
/** The lead photo of each Wikipedia article, by "<lang>:<title>". */
let leads: Record<string, string>;
let found: Record<string, string[]>;
/** Search results without the map filter, by text. */
let anywhere: Record<string, string[]>;
const searches: string[] = [];
/** What Commons was searched for. */
const photoSearches: string[] = [];
let files: CommonsFile[];

const wiki = vi.fn(async (base: string, params: Record<string, string | number>) => {
  if (params.prop === "pageimages") {
    const lang = new URL(base).hostname.split(".")[0];
    const pageimage = leads[`${lang}:${params.titles}`];
    return { query: { pages: [{ title: String(params.titles), ...(pageimage ? { pageimage } : {}) }] } };
  }
  if (params.list === "search") {
    const text = String(params.srsearch);
    searches.push(text);
    const hits = (text.includes("nearcoord") ? found : anywhere)[text.split(" haswbstatement")[0]];
    return { query: { search: (hits ?? []).map((title) => ({ title })) } };
  }
  const ids = String(params.ids).split("|");
  const entities: Record<string, unknown> = {};
  for (const id of ids) {
    const item = items[id];
    if (!item) continue;
    entities[id] =
      String(params.props).includes("claims")
        ? {
            sitelinks: Object.fromEntries(Object.entries(item.wikis ?? {}).map(([site, title]) => [site, { title }])),
            claims: {
              ...(item.at ? { P625: [{ mainsnak: { datavalue: { value: { latitude: item.at[0], longitude: item.at[1] } } } }] } : {}),
              P31: (item.kinds ?? []).map((k) => ({ mainsnak: { datavalue: { value: { id: k } } } })),
              ...(item.people ? { P1082: [{ mainsnak: { datavalue: { value: { amount: `+${item.people}` } } } }] } : {}),
              ...Object.fromEntries(Object.entries(item.images ?? {}).map(([p, names]) => [p, names.map((n) => ({ mainsnak: { datavalue: { value: n } } }))])),
            },
          }
        : {
            ...(String(params.props).includes("sitelinks")
              ? { sitelinks: Object.fromEntries(Object.entries(item.wikis ?? {}).map(([site, title]) => [site, { title }])) }
              : {}),
            labels: Object.fromEntries(item.labels.map((value, i) => [i ? `l${i}` : "en", { value }])),
            aliases: { en: (item.aliases ?? []).map((value) => ({ value })) },
          };
  }
  return { entities };
});
const commonsFiles = vi.fn(async (names: string[]) => names.flatMap((n) => files.filter((f) => f.name === n)));
/** The photos Commons' reviewers chose that show an item, by its id. */
let reviewed: Record<string, CommonsFile[]>;
/** The other photos Commons says show an item, by its id. */
let tagged: Record<string, CommonsFile[]>;
/** Those filed in a category, by its search. */
let filed: Record<string, CommonsFile[]>;
const searchPhotos = vi.fn(async (search: string) => {
  photoSearches.push(search);
  const item = /P180=(Q\d+)/.exec(search)?.[1];
  return (item ? (search.includes("P6731") ? reviewed : tagged)[item] : filed[search]) ?? [];
});
const servedPhotoUrls = vi.fn((f: CommonsFile, widths: number[]) => widths.map((w) => `/api/images/wikimedia/aaaaaaaaaaaaaaaaaaaa-${w}.jpg?f=${f.name}`));

vi.mock("@/lib/images/wikimedia", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./wikimedia")>()),
  wiki: (...a: Parameters<typeof wiki>) => wiki(...a),
  commonsFiles: (...a: Parameters<typeof commonsFiles>) => commonsFiles(...a),
  searchPhotos: (...a: Parameters<typeof searchPhotos>) => searchPhotos(...a),
  servedPhotoUrls: (...a: Parameters<typeof servedPhotoUrls>) => servedPhotoUrls(...a),
}));

const { bareName, buildLandmarkPhoto, findLandmarkPhoto, itemMatch, nameMatch, namesAgree, nameTokens, nameVariants, placeName } = await import("./wikimedia-landmark");

const photo = (name: string, extra: Partial<CommonsFile> = {}): CommonsFile => ({
  name,
  width: 3000,
  height: 2000,
  mime: "image/jpeg",
  license: "CC BY-SA 4.0",
  artist: "A Photographer",
  restrictions: "",
  ...extra,
});
const PARIS: [number, number] = [48.8584, 2.2945];
const signal = new AbortController().signal;
const match = (a: string, b: string) => nameMatch(nameTokens(a), nameTokens(b));

beforeEach(() => {
  items = {};
  leads = {};
  found = {};
  anywhere = {};
  files = [];
  reviewed = {};
  tagged = {};
  filed = {};
  photoSearches.length = 0;
  searches.length = 0;
  vi.clearAllMocks();
});

describe("nameTokens", () => {
  it("compares words without accents, small words, plurals or the language of a kind of place", () => {
    expect(nameTokens("Basilique du Sacré-Cœur de Montmartre")).toEqual(["basilica", "sacre", "coeur", "montmartre"]);
    expect(nameTokens("Museu Picasso")).toEqual(nameTokens("Picasso Museum").reverse());
    expect(nameTokens("Tegallalang Rice Terraces")).toEqual(nameTokens("Tegallalang Rice Terrace"));
  });
});

describe("nameVariants", () => {
  it("names the place without what the activity does there, and each part of a double name", () => {
    expect(nameVariants(["Lunch at Katz's Delicatessen"])).toContain("Katz's Delicatessen");
    expect(nameVariants(["La Pedrera - Casa Milà"])).toEqual(expect.arrayContaining(["La Pedrera", "Casa Milà"]));
    expect(nameVariants(["Kinkaku-ji (Golden Pavilion)"])).toEqual(expect.arrayContaining(["Kinkaku-ji", "Golden Pavilion"]));
  });

  it("keeps the whole name of a place that starts like a small word", () => {
    for (const [name, place] of [
      ["Visit Tokyo Tower", "Tokyo Tower"],
      ["Visit Atlantis Books", "Atlantis Books"],
      ["Explore Inverness Castle", "Inverness Castle"],
      ["Visit Theatre Royal", "Theatre Royal"],
      ["Tour Ofuna Kannon", "Ofuna Kannon"],
      ["Explore Ontario Place", "Ontario Place"],
    ]) {
      expect(bareName(name), name).toBe(place);
    }
    expect(bareName("Walk along the Seine")).toBe("the Seine");
    expect(bareName("Walk across Ponte Vecchio")).toBe("Ponte Vecchio");
    expect(bareName("Hike up Montjuic")).toBe("Montjuic");
  });

  it("names the place without what the activity does there, in the plans' other languages", () => {
    for (const [name, place] of [
      ["Visita al Colosseo", "Colosseo"],
      ["Passeggiata sul Lago di Caldonazzo", "Lago di Caldonazzo"],
      ["Esplorazione del borgo di Baselga di Piné", "borgo di Baselga di Piné"],
      ["Paseo por el Retiro", "el Retiro"],
      ["Passeio pelo Bairro Alto", "Bairro Alto"],
      ["Visita ao MoMA (Museum of Modern Art)", "MoMA (Museum of Modern Art)"],
      ["Sunset from Gianicolo Hill", "Gianicolo Hill"],
    ]) {
      expect(bareName(name), name).toBe(place);
    }
  });

  it("names each of two sights joined by 'and', in the plans' languages", () => {
    expect(nameVariants(["Roman Forum and Palatine Hill"])).toEqual(expect.arrayContaining(["Roman Forum", "Palatine Hill"]));
    expect(nameVariants(["Visita al Pantheon e Piazza Navona"])).toEqual(expect.arrayContaining(["Pantheon", "Piazza Navona"]));
    expect(nameVariants(["Sagrada Família y Park Güell"])).toEqual(expect.arrayContaining(["Sagrada Família", "Park Güell"]));
  });

  it("keeps a name of two words and a meal's name whole: one shop, one restaurant", () => {
    expect(nameVariants(["Fortnum and Mason"])).toEqual(["Fortnum and Mason"]);
    expect(nameVariants(["Dinner at Salt and Pepper Grill"], true)).toEqual(["Dinner at Salt and Pepper Grill", "Salt and Pepper Grill"]);
  });

  it("takes two kinds of place together for a name, one alone for none", () => {
    expect(nameVariants(["Tower Bridge"])).toEqual(["Tower Bridge"]);
    expect(nameVariants(["Visit Tower Bridge"])).toContain("Tower Bridge");
    expect(nameVariants(["Museum"])).toEqual([]);
    expect(nameVariants(["Museo, museum"])).toEqual([]);
    expect(placeName("Tower Bridge | London")).toBe("Tower Bridge");
  });

  it("drops a part that only says what kind of place it is", () => {
    expect(nameVariants(["Restaurant - Cervejaria Ramiro"])).not.toContain("Restaurant");
  });

  it("keeps a meal's first part only: the others say where it is", () => {
    expect(nameVariants(["Lunch at Afuri Ramen (Harajuku)"], true)).toEqual(["Lunch at Afuri Ramen (Harajuku)", "Afuri Ramen (Harajuku)", "Afuri Ramen"]);
    expect(nameVariants(["Levain Bakery (Flatiron)"], true)).not.toContain("Flatiron");
    expect(nameVariants(["Dinner at Omoide Yokocho (Piss Alley)"], true)).toContain("Omoide Yokocho");
    expect(nameVariants(["Restaurant - Cervejaria Ramiro"], true)).toContain("Cervejaria Ramiro");
  });
});

describe("nameMatch", () => {
  it("matches the same place under another wording, language or extra kind word", () => {
    for (const [a, b] of [
      ["Meiji Jingu", "Meiji Jingū"],
      ["Meiji Jingu", "Meiji Shrine"],
      ["Fish Market Tsukiji Outer Market", "Tsukiji fish market"],
      ["Basilica of the Sagrada Familia", "Sagrada Família"],
      ["Imperial Palace East National Gardens", "East Gardens of the Imperial Palace"],
      ["Picasso Museum Barcelona", "Museu Picasso"],
      ["Yanaka Ginza", "Yanaka Ginza Shopping Street"],
      ["Hamarikyu Gardens", "Hama-rikyū Gardens"],
      ["Hachiko Statue", "Statue of Hachikō"],
      ["Eiffel Tower", "Tour Eiffel"],
      ["Brukenthal National Museum", "Brukenthal Museum"],
      ["Ancient Roman Theatre of Plovdiv", "Roman theatre of Plovdiv"],
      ["Gion", "Gion District"],
    ]) {
      expect(match(a, b), `${a} / ${b}`).toBeGreaterThan(0);
    }
  });

  it("does not take the landmark next door, another kind of place named alike", () => {
    for (const [a, b] of [
      ["Ancient Stadium of Philippopolis", "Ancient theatre of Philippopolis"],
      // A kind the list doesn't know is still a word the item's name lacks.
      ["Ancient Odeon of Philippopolis", "Ancient theatre of Philippopolis"],
      ["Charles Bridge", "Charles Bridge Museum"],
      ["Roman Baths of Plovdiv", "Roman Stadium of Plovdiv"],
    ]) {
      expect(match(a, b), `${a} / ${b}`).toBe(0);
    }
  });

  it("does not take a neighbour, a part, or another thing named after the place", () => {
    for (const [a, b] of [
      ["Times Square", "Times Square Ball"],
      ["Old Town Square", "Old Town Square Hotel"],
      ["Asakusa", "Asakusa Station"],
      ["Musée de Montmartre", "Montmartre"],
      ["Armando al Pantheon", "Pantheon"],
      ["La Galerie", "Berlinische Galerie"],
      ["Prague Jewish Quarter", "Jewish Museum in Prague"],
      ["Narita International Airport", "Narita International Airport Corporation"],
      ["Eiffel Tower", "Rosa 'Eiffel Tower'"],
    ]) {
      expect(match(a, b), `${a} / ${b}`).toBe(0);
    }
  });

  it("names Google's place by its first part: the rest says where it is", () => {
    expect(placeName("Tablao Flamenco Cordobes | Barcelona")).toBe("Tablao Flamenco Cordobes");
    expect(placeName("Restaurant | Cervejaria Ramiro")).toBe("Cervejaria Ramiro");
    expect(placeName("Akvariet i Bergen - The National Aquarium")).toBe("Akvariet i Bergen - The National Aquarium");
    expect(placeName("Ben & Jerry's")).toBe("Ben & Jerry's");
    expect(placeName("Kinkaku-ji")).toBe("Kinkaku-ji");
  });

  it("tells Google's name for an activity's place apart from a place Google took it for", () => {
    expect(namesAgree("Colosseum", "Colosseo")).toBe(true);
    expect(namesAgree("Visit the Sagrada Familia", "Basílica de la Sagrada Família")).toBe(true);
    expect(namesAgree("Longshan Temple", "Lungshan Temple")).toBe(true);
    expect(namesAgree("Cena ai banchi di cibo di Djemaa el-Fna", "Jemaa el-Fnaa")).toBe(true);
    expect(namesAgree("Parque Ueno y Museo Nacional de Tokio", "Tokyo National Museum")).toBe(true);
    expect(namesAgree("Buda Castle District Exploration", "Castle District")).toBe(true);
    expect(namesAgree("Dinner at Felice a Testaccio", "Colosseum")).toBe(false);
    expect(namesAgree("Check-out and Departure", "Duck Creek Village")).toBe(false);
    expect(namesAgree("Lunch in the Latin Quarter", "Cathédrale Notre-Dame de Paris")).toBe(false);
  });

  it("reads a label's part before a comma as the place's name, the rest says where it is", () => {
    expect(itemMatch(["Riverside Market"], { labels: { en: { value: "Riverside Market, Christchurch" } } })).toBeGreaterThan(0);
    expect(itemMatch(["Christchurch"], { labels: { en: { value: "Riverside Market, Christchurch" } } })).toBe(0);
  });

  it("reads a name without the trip's city in it, and still not the place next door", () => {
    const named = (value: string) => ({ labels: { en: { value } } });
    expect(itemMatch(["Royal Palace"], named("Royal Palace of Madrid"))).toBe(0);
    expect(itemMatch(["Royal Palace"], named("Royal Palace of Madrid"), "Madrid, Spain")).toBeGreaterThan(1.9);
    expect(itemMatch(["Cloth Hall"], named("Kraków Cloth Hall"), "Krakow, Poland")).toBeGreaterThan(1.9);
    expect(itemMatch(["Royal Palace"], named("Royal Palace of Brussels"), "Madrid, Spain")).toBe(0);
    expect(itemMatch(["Cloth Hall"], named("Kraków Cloth Hall Gallery"), "Krakow, Poland")).toBe(0);
    expect(itemMatch(["Museum of Dreams"], named("Museum of Rome"), "Rome, Italy")).toBe(0);
    // The name as the activity has it comes first.
    expect(itemMatch(["Royal Palace"], named("Royal Palace"), "Madrid, Spain")).toBeGreaterThan(itemMatch(["Royal Palace"], named("Royal Palace of Madrid"), "Madrid, Spain"));
  });

  it("ranks a label above an alias with the same words", () => {
    const variants = ["Asakusa"];
    expect(itemMatch(variants, { labels: { en: { value: "Asakusa" } } })).toBeGreaterThan(
      itemMatch(variants, { labels: { en: { value: "Senso" } }, aliases: { en: [{ value: "Asakusa" }] } }),
    );
  });
});

describe("findLandmarkPhoto", () => {
  it("takes the best-named item near the activity, and its first usable view", async () => {
    found["Eiffel Tower"] = ["Q1", "Q2"];
    items.Q1 = { labels: ["Rosa 'Eiffel Tower'"], images: { P18: ["Rose.jpg"] } };
    items.Q2 = { labels: ["Eiffel Tower", "Tour Eiffel"], at: [48.8583, 2.2944], images: { P18: ["Tower portrait.jpg"], P3451: ["Tower at night.jpg"] } };
    files = [photo("Tower portrait.jpg", { width: 2000, height: 3000 }), photo("Tower at night.jpg"), photo("Rose.jpg")];
    const result = await findLandmarkPhoto({ names: ["Eiffel Tower"], lat: PARIS[0], lng: PARIS[1] }, signal);
    expect(result?.name).toBe("Tower at night.jpg");
    expect(searches[0]).toBe("Eiffel Tower haswbstatement:P18 nearcoord:1500m,48.85840,2.29450");
  });

  it("takes a square view of the place, but not one taller than wide", async () => {
    found["Wiener Riesenrad"] = ["Q9"];
    items.Q9 = { labels: ["Wiener Riesenrad"], at: [48.2166, 16.3958], images: { P18: ["Wheel.jpg"] } };
    const q = { names: ["Wiener Riesenrad"], lat: 48.2166, lng: 16.3958 };
    files = [photo("Wheel.jpg", { width: 2560, height: 2560 })];
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Wheel.jpg");
    files = [photo("Wheel.jpg", { width: 1200, height: 1600 })];
    expect(await findLandmarkPhoto(q, signal)).toBeNull();
  });

  it("takes the photo its Wikipedia articles lead with when its own are all taller than wide", async () => {
    found["Piazza Navona"] = ["Q5"];
    items.Q5 = { labels: ["Piazza Navona"], at: [41.8992, 12.4731], images: { P18: ["Navona tall.jpg"] }, wikis: { enwiki: "Piazza Navona", itwiki: "Piazza Navona" } };
    leads["it:Piazza Navona"] = "Navona tall.jpg";
    leads["en:Piazza Navona"] = "Navona wide.jpg";
    files = [photo("Navona tall.jpg", { width: 816, height: 1280 }), photo("Navona wide.jpg")];
    const q = { names: ["Piazza Navona"], lat: 41.8992, lng: 12.4731 };
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Navona wide.jpg");

    // Nor any of its articles' lead photos: nothing.
    files = [photo("Navona tall.jpg", { width: 816, height: 1280 }), photo("Navona wide.jpg", { width: 1600, height: 2400 })];
    expect(await findLandmarkPhoto(q, signal)).toBeNull();
  });

  it("takes the photo its Wikipedia articles lead with over its own: a painting, an old print, a view from inside", async () => {
    found["Piazza Signoria"] = ["Q8"];
    items.Q8 = {
      labels: ["Piazza della Signoria"],
      at: [43.7696, 11.2558],
      images: { P18: ["Zocchi - The Piazza della Signoria.jpg"] },
      wikis: { enwiki: "Piazza della Signoria", itwiki: "Piazza della Signoria" },
    };
    leads["it:Piazza della Signoria"] = "Piazza Signoria - Firenze.jpg";
    files = [photo("Zocchi - The Piazza della Signoria.jpg"), photo("Piazza Signoria - Firenze.jpg")];
    const q = { names: ["Piazza della Signoria"], lat: 43.7696, lng: 11.2558 };
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Piazza Signoria - Firenze.jpg");
    // The first wiki in order whose lead will do.
    leads["en:Piazza della Signoria"] = "Signoria from the Uffizi.jpg";
    files.push(photo("Signoria from the Uffizi.jpg"));
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Signoria from the Uffizi.jpg");
  });

  it("keeps its own photo when its articles lead with none that will do, or it has none", async () => {
    found["Eiffel Tower"] = ["Q8"];
    items.Q8 = { labels: ["Eiffel Tower"], at: [48.8583, 2.2944], images: { P18: ["Tower at night.jpg"] }, wikis: { enwiki: "Eiffel Tower" } };
    leads["en:Eiffel Tower"] = "Tower portrait.jpg";
    files = [photo("Tower portrait.jpg", { width: 2000, height: 3000 }), photo("Tower at night.jpg")];
    const q = { names: ["Eiffel Tower"], lat: PARIS[0], lng: PARIS[1] };
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Tower at night.jpg");
    leads = {};
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Tower at night.jpg");
  });

  it("asks for its other articles only when the English one leads with none that will do", async () => {
    const asked = () => wiki.mock.calls.filter(([, p]) => p.prop === "pageimages").map(([base]) => new URL(base).hostname.split(".")[0]);
    found["Eiffel Tower"] = ["Q8"];
    items.Q8 = { labels: ["Eiffel Tower"], at: [48.8583, 2.2944], wikis: { enwiki: "Eiffel Tower", dewiki: "Eiffelturm", frwiki: "Tour Eiffel" } };
    leads["en:Eiffel Tower"] = "Tower by day.jpg";
    leads["de:Eiffelturm"] = "Turm.jpg";
    files = [photo("Tower by day.jpg"), photo("Turm.jpg")];
    const q = { names: ["Eiffel Tower"], lat: PARIS[0], lng: PARIS[1] };
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Tower by day.jpg");
    expect(asked()).toEqual(["en"]);

    wiki.mockClear();
    files = [photo("Tower by day.jpg", { license: "GFDL" }), photo("Turm.jpg")];
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Turm.jpg");
    expect(asked()).toEqual(["en", "de", "fr"]);
    expect(searchPhotos).not.toHaveBeenCalled();
  });

  it("takes a reviewed photo named after the place when it has none of its own that will do", async () => {
    found["Tower Bridge"] = ["Q8"];
    items.Q8 = { labels: ["Tower Bridge", "Puente de la Torre"], at: [51.5055, -0.0754], images: { P18: ["Bridge tall.jpg"] } };
    files = [photo("Bridge tall.jpg", { width: 2000, height: 3000 })];
    reviewed.Q8 = [
      photo("London City Hall at dusk.jpg"),
      photo("Tower Bridge tall.jpg", { width: 2000, height: 3000 }),
      photo("Tower Bridge old scan.jpg", { license: "GFDL" }),
      photo("Puente_de_la_Torre,_Londres.jpg"),
      photo("Tower Bridge by night.jpg"),
    ];
    const q = { names: ["Tower Bridge"], lat: 51.5055, lng: -0.0754 };
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Puente_de_la_Torre,_Londres.jpg");
    expect(photoSearches).toEqual(["haswbstatement:P180=Q8 haswbstatement:P6731=Q63348069"]);

    reviewed.Q8 = [photo("London City Hall at dusk.jpg"), photo("The bridge.jpg")];
    expect(await findLandmarkPhoto(q, signal)).toBeNull();
  });

  it("leaves out a reviewed photo whose title names another kind of place beside it", async () => {
    found["Tower London"] = ["Q8"];
    items.Q8 = { labels: ["Tower of London", "Torre de Londres"], at: [51.5081, -0.0761] };
    const q = { names: ["Tower of London"], lat: 51.5081, lng: -0.0761 };
    reviewed.Q8 = [photo("Puente de la Torre, Londres, Inglaterra.jpg"), photo("La Torre, Londres, Inglaterra.jpg")];
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("La Torre, Londres, Inglaterra.jpg");
    reviewed.Q8 = [photo("Puente de la Torre, Londres, Inglaterra.jpg")];
    expect(await findLandmarkPhoto(q, signal)).toBeNull();
  });

  describe("among the photos that show it", () => {
    const q = { names: ["Kiyomizu-dera"], lat: 34.9949, lng: 135.785 };
    const pick = async (...titles: string[]) => {
      tagged.Q8 = titles.map((t) => photo(`${t}.jpg`));
      return (await findLandmarkPhoto(q, signal))?.name.replace(".jpg", "") ?? null;
    };
    beforeEach(() => {
      found["Kiyomizu dera"] = ["Q8"];
      items.Q8 = { labels: ["Kiyomizu-dera"], at: [34.9949, 135.785] };
    });

    it("takes the photo of it whose title says least besides its name", async () => {
      expect(await pick("Kiyomizu-dera with the autumn leaves around", "Kiyomizu-dera, Kyoto, 2016-11 01", "Kiyomizu-dera, Kyoto, 2016-11 02")).toBe("Kiyomizu-dera, Kyoto, 2016-11 01");
      expect(photoSearches).toEqual(["haswbstatement:P180=Q8 haswbstatement:P6731=Q63348069", "haswbstatement:P180=Q8"]);
      // One the site can't show doesn't count.
      tagged.Q8 = [photo("Kiyomizu-dera.jpg", { width: 2000, height: 3000 }), photo("Kiyomizu-dera at dawn.jpg")];
      expect((await findLandmarkPhoto(q, signal))?.name).toBe("Kiyomizu-dera at dawn.jpg");
    });

    it("takes the first reviewed one so named, and one with another title only when there is no better", async () => {
      reviewed.Q8 = [photo("Pink swanboat near Kiyomizu-dera.jpg"), photo("Kiyomizu-dera.jpg", { width: 900, height: 2000 }), photo("Kiyomizu-dera signpost.jpg"), photo("Kiyomizu-dera seen over the red maples on a quiet autumn evening.jpg"), photo("Kiyomizu-dera.jpg")];
      expect(await pick("Kiyomizu-dera")).toBe("Kiyomizu-dera seen over the red maples on a quiet autumn evening");
      expect(photoSearches).toHaveLength(1);
      reviewed.Q8 = [photo("Kyoto street.jpg"), photo("Pink swanboat near Kiyomizu-dera.jpg")];
      expect(await pick("Kiyomizu-dera 4")).toBe("Kiyomizu-dera 4");
      expect(await pick("Shop Kiyomizu-dera")).toBe("Pink swanboat near Kiyomizu-dera");
    });

    it("takes one whose title starts with the name, after a city at most", async () => {
      expect(await pick("Kyoto, Kiyomizu-dera 3")).toBe("Kyoto, Kiyomizu-dera 3");
      expect(await pick("Kyoto Japan - Kiyomizu-dera")).toBe("Kyoto Japan - Kiyomizu-dera");
      expect(await pick("Kiyomizu-dera_Kyoto")).toBe("Kiyomizu-dera_Kyoto");
      for (const title of ["Shop Kiyomizu-dera", "Four ladies near Kiyomizu-dera", "Four smiling ladies, Kiyomizu-dera", "Kyoto, Japan, Asia, Kiyomizu-dera", "Kyoto in November"]) expect(await pick(title), title).toBeNull();
    });

    it("takes none whose title says much more than the name", async () => {
      expect(await pick("Kiyomizu-dera in the evening light, Kyoto, Japan 3")).toBe("Kiyomizu-dera in the evening light, Kyoto, Japan 3");
      expect(await pick("Kiyomizu-dera in the warm evening light, Kyoto, Japan 3")).toBeNull();
      // A word said twice counts once.
      expect(await pick("Kyoto, Kiyomizu-dera at dawn in May, Kyoto, Japan")).toBe("Kyoto, Kiyomizu-dera at dawn in May, Kyoto, Japan");
    });

    it("takes none whose title says it shows a station, hotel or statue, unless the place is one", async () => {
      expect(await pick("Kiyomizu-dera station")).toBeNull();
      expect(await pick("Kiyomizu-dera Hotel, Kyoto")).toBeNull();
      items.Q8.labels = ["Kiyomizu-dera", "Kiyomizu-dera Station"];
      expect(await pick("Kiyomizu-dera station")).toBe("Kiyomizu-dera station");
    });

    it("takes none whose title names a thing there or another kind of place", async () => {
      for (const title of ["Kiyomizu-dera sign 2", "Kiyomizu-dera, menu", "Kiyomizu-dera, altar", "Kiyomizu-dera bridge"]) expect(await pick(title), title).toBeNull();
    });

    it("takes none for a museum or an art gallery, whose photos can show others' works", async () => {
      for (const kind of ["Q33506", "Q207694", "Q1007870"]) {
        items.Q8.kinds = [kind];
        expect(await pick("Kiyomizu-dera"), kind).toBeNull();
      }
      items.Q8.kinds = ["Q16970"];
      expect(await pick("Kiyomizu-dera")).toBe("Kiyomizu-dera");
      for (const label of ["Museo Kiyomizu-dera", "Kiyomizu-dera Gallery"]) {
        items.Q8.labels = ["Kiyomizu-dera", label];
        expect(await pick("Kiyomizu-dera"), label).toBeNull();
      }
      reviewed.Q8 = [photo("Pink swanboat near Kiyomizu-dera.jpg")];
      expect(await pick("Kiyomizu-dera")).toBe("Pink swanboat near Kiyomizu-dera");
      reviewed.Q8.push(photo("Kiyomizu-dera 9.jpg"));
      expect(await pick("Kiyomizu-dera")).toBe("Kiyomizu-dera 9");
    });

    it("then looks among those filed under the place", async () => {
      items.Q8.images = { P373: ['Kiyomizu-dera "main"'] };
      filed['incategory:"Kiyomizu-dera main"'] = [photo("Kyoto street.jpg"), photo("Kiyomizu-dera hall of worship.jpg"), photo("Kiyomizu-dera 7.jpg")];
      expect(await pick("Four ladies near Kiyomizu-dera")).toBe("Kiyomizu-dera 7");
      expect(photoSearches.at(-1)).toBe('incategory:"Kiyomizu-dera main"');
      expect(await pick("Kiyomizu-dera from above")).toBe("Kiyomizu-dera from above");
    });
  });

  it("takes no panorama too wide for a card, and no old picture", async () => {
    found["Roman Forum"] = ["Q8"];
    items.Q8 = { labels: ["Roman Forum"], at: [41.8925, 12.4853], images: { P18: ["Forum panorama.jpg", "Forum engraving.jpg", "Forum wide.jpg"] } };
    files = [photo("Forum panorama.jpg", { width: 13000, height: 2500 }), photo("Forum engraving.jpg", { old: true }), photo("Forum wide.jpg", { width: 5000, height: 2000 })];
    expect((await findLandmarkPhoto({ names: ["Roman Forum"], lat: 41.8925, lng: 12.4853 }, signal))?.name).toBe("Forum wide.jpg");
  });

  it("reads the place's name in a reviewed photo's title in any of its languages", async () => {
    found["Eiffel Tower"] = ["Q8"];
    items.Q8 = { labels: ["Eiffel Tower", "Eiffelturm"], at: [48.8583, 2.2944] };
    reviewed.Q8 = [photo("Paris bei Nacht.jpg"), photo("Eiffelturm bei Nacht.jpg")];
    expect((await findLandmarkPhoto({ names: ["Eiffel Tower"], lat: PARIS[0], lng: PARIS[1] }, signal))?.name).toBe("Eiffelturm bei Nacht.jpg");
  });

  it("takes no collage of several views, from its articles or its own", async () => {
    found["Montmartre"] = ["Q8"];
    items.Q8 = { labels: ["Montmartre"], at: [48.8867, 2.3431], images: { P18: ["Montmartre_montage_2.jpg", "Sacre-Coeur from the steps.jpg"] }, wikis: { enwiki: "Montmartre", frwiki: "Montmartre" } };
    leads["en:Montmartre"] = "Montmartre montage.jpg";
    leads["fr:Montmartre"] = "Collage Montmartre.jpg";
    files = [photo("Montmartre montage.jpg"), photo("Collage Montmartre.jpg"), photo("Montmartre_montage_2.jpg"), photo("Sacre-Coeur from the steps.jpg")];
    expect((await findLandmarkPhoto({ names: ["Montmartre"], lat: 48.8867, lng: 2.3431 }, signal))?.name).toBe("Sacre-Coeur from the steps.jpg");
    // A mountain is not a montage.
    leads["en:Montmartre"] = "Montagne Sainte-Genevieve view.jpg";
    files.push(photo("Montagne Sainte-Genevieve view.jpg"));
    expect((await findLandmarkPhoto({ names: ["Montmartre"], lat: 48.8867, lng: 2.3431 }, signal))?.name).toBe("Montagne Sainte-Genevieve view.jpg");
  });

  it("finds a sight named with another one: either is the place", async () => {
    found["Roman OR Forum OR Palatine OR Hill"] = ["Q6", "Q7"];
    items.Q6 = { labels: ["Palatine Hill"], at: [41.8894, 12.4875], images: { P18: ["Palatine.jpg"] } };
    items.Q7 = { labels: ["Roman Forum"], at: [41.8925, 12.4853], images: { P18: ["Forum.jpg"] } };
    files = [photo("Palatine.jpg"), photo("Forum.jpg")];
    const result = await findLandmarkPhoto({ names: ["Roman Forum and Palatine Hill"], lat: 41.8925, lng: 12.4853 }, signal);
    expect(["Palatine.jpg", "Forum.jpg"]).toContain(result?.name);
  });

  it("finds a sight whose name there has the trip's city in it", async () => {
    found["Royal Palace"] = ["Q7"];
    items.Q7 = { labels: ["Royal Palace of Madrid"], at: PARIS, images: { P18: ["Palace.jpg"] } };
    files = [photo("Palace.jpg")];
    const q = { names: ["Royal Palace"], lat: PARIS[0], lng: PARIS[1] };
    expect(await findLandmarkPhoto(q, signal)).toBeNull();
    expect((await findLandmarkPhoto({ ...q, destination: "Madrid, Spain" }, signal))?.name).toBe("Palace.jpg");
  });

  it("knows a sight by its article's title when its own names are others", async () => {
    found["Cloth Hall"] = ["Q9"];
    items.Q9 = { labels: ["Sukiennice"], wikis: { enwiki: "Kraków Cloth Hall" }, at: PARIS, images: { P18: ["Sukiennice.jpg"] } };
    files = [photo("Sukiennice.jpg")];
    expect((await findLandmarkPhoto({ names: ["Cloth Hall"], lat: PARIS[0], lng: PARIS[1], destination: "Krakow, Poland" }, signal))?.name).toBe("Sukiennice.jpg");
  });

  it("finds nothing when the place named alike is far away, or is a station", async () => {
    found["Old Town Square"] = ["Q3"];
    items.Q3 = { labels: ["Old Town Square"], at: [50.0875, 14.4213], images: { P18: ["Square.jpg"] } };
    files = [photo("Square.jpg")];
    expect(await findLandmarkPhoto({ names: ["Old Town Square"], lat: PARIS[0], lng: PARIS[1] }, signal)).toBeNull();

    found["Canal Saint-Martin"] = ["Q4"];
    items.Q4 = { labels: ["Canal Saint-Martin"], at: PARIS, kinds: ["Q953806"], images: { P18: ["Stop.jpg"] } };
    files = [photo("Stop.jpg")];
    expect(await findLandmarkPhoto({ names: ["Canal Saint-Martin"], lat: PARIS[0], lng: PARIS[1] }, signal)).toBeNull();
  });

  it("searches for any of the words when all of them find nothing named alike", async () => {
    found["Sacred Monkey Forest Sanctuary"] = [];
    found["Sacred OR Monkey OR Forest OR Sanctuary"] = ["Q5"];
    items.Q5 = { labels: ["Ubud Monkey Forest"], aliases: ["Sacred Monkey Forest Sanctuary"], at: [-8.519, 115.258], images: { P18: ["Forest.jpg"] } };
    files = [photo("Forest.jpg")];
    const result = await findLandmarkPhoto({ names: ["Sacred Monkey Forest Sanctuary"], lat: -8.5188, lng: 115.2585 }, signal);
    expect(result?.name).toBe("Forest.jpg");
    expect(searches).toHaveLength(2);
  });

  it("finds a sight Wikidata's map search leaves out by its name, among places that share it, by its own coordinates", async () => {
    anywhere["Ponte Vecchio"] = ["Q10", "Q12", "Q11"];
    items.Q10 = { labels: ["Ponte Vecchio"], at: [45.7663, 11.7311], images: { P18: ["Bassano.jpg"] } };
    items.Q12 = { labels: ["Ponte Vecchio"], at: [44.4949, 11.3426], images: { P18: ["Bologna.jpg"] } };
    items.Q11 = { labels: ["Ponte Vecchio"], at: [43.768, 11.2532], images: { P18: ["Florence.jpg"] } };
    files = [photo("Bassano.jpg"), photo("Bologna.jpg"), photo("Florence.jpg")];
    expect((await findLandmarkPhoto({ names: ["Ponte Vecchio"], lat: 43.768, lng: 11.2531 }, signal))?.name).toBe("Florence.jpg");
    expect(searches.at(-1)).toBe("Ponte Vecchio haswbstatement:P18");

    // Named alike only far away: nothing.
    expect(await findLandmarkPhoto({ names: ["Ponte Vecchio"], lat: 41.9, lng: 12.5 }, signal)).toBeNull();
  });

  it("does not look for a meal anywhere but near", async () => {
    anywhere["Trattoria Mario"] = ["Q13"];
    items.Q13 = { labels: ["Trattoria Mario"], at: [43.776, 11.2537], images: { P18: ["Mario.jpg"] } };
    files = [photo("Mario.jpg")];
    expect(await findLandmarkPhoto({ names: ["Trattoria Mario"], lat: 43.776, lng: 11.2537, meal: true }, signal)).toBeNull();
    expect(searches.every((s) => s.includes("nearcoord"))).toBe(true);
  });

  it("searches a meal by all of its name's words only", async () => {
    // Only the any-word search would find it, and a meal no longer makes that search.
    found["Trattoria Mario"] = [];
    found["Trattoria OR Mario"] = ["Q13"];
    items.Q13 = { labels: ["Trattoria Mario"], at: [43.776, 11.2537], images: { P18: ["Mario.jpg"] } };
    files = [photo("Mario.jpg")];
    expect(await findLandmarkPhoto({ names: ["Trattoria Mario"], lat: 43.776, lng: 11.2537, meal: true }, signal)).toBeNull();
    expect(searches).toEqual(["Trattoria Mario haswbstatement:P18 nearcoord:1500m,43.77600,11.25370"]);
    // A sight named alike still gets the any-word search.
    searches.length = 0;
    await findLandmarkPhoto({ names: ["Trattoria Mario"], lat: 43.776, lng: 11.2537 }, signal);
    expect(searches.some((s) => s.startsWith("Trattoria OR Mario"))).toBe(true);
  });

  it("finds nothing for a meal named like the town it is in", async () => {
    found["Ciudad Condal"] = ["Q8"];
    items.Q8 = { labels: ["Barcelona"], aliases: ["Ciudad Condal"], at: [41.3825, 2.1769], people: 1620343, images: { P18: ["Sagrada.jpg"] } };
    files = [photo("Sagrada.jpg")];
    const q = { names: ["Ciudad Condal"], lat: 41.387, lng: 2.17 };
    expect(await findLandmarkPhoto({ ...q, meal: true }, signal)).toBeNull();
    expect((await findLandmarkPhoto(q, signal))?.name).toBe("Sagrada.jpg");
  });

  it("gives a meal in a district the district's photo when the district is all it names", async () => {
    found["Trastevere"] = ["Q9"];
    items.Q9 = { labels: ["Trastevere"], at: [41.8894, 12.4703], people: 38000, images: { P18: ["Trastevere.jpg"] } };
    files = [photo("Trastevere.jpg")];
    const result = await findLandmarkPhoto({ names: ["Dinner in Trastevere"], lat: 41.8889, lng: 12.4695, meal: true }, signal);
    expect(result?.name).toBe("Trastevere.jpg");
  });

  it("finds nothing for a restaurant Wikidata doesn't know", async () => {
    found["Restaurante O Frade"] = ["Q6"];
    items.Q6 = { labels: ["Monumento Natural O Frade"], at: [38.7, -9.2], images: { P18: ["Rock.jpg"] } };
    expect(await findLandmarkPhoto({ names: ["Restaurante O Frade"], lat: 38.7, lng: -9.2 }, signal)).toBeNull();
  });
});

describe("buildLandmarkPhoto", () => {
  it("gives the photo at card and sheet widths and serves the card one", async () => {
    found["Belém Tower"] = ["Q7"];
    items.Q7 = { labels: ["Belém Tower"], at: [38.6916, -9.216], images: { P18: ["Belem.jpg"] } };
    files = [photo("Belem.jpg")];
    const url = await buildLandmarkPhoto({ names: ["Belém Tower"], lat: 38.6916, lng: -9.216 }, signal);
    expect(servedPhotoUrls).toHaveBeenCalledWith(files[0], [500, 960]);
    expect(url).toBe("/api/images/wikimedia/aaaaaaaaaaaaaaaaaaaa-500.jpg?f=Belem.jpg");
  });
});
