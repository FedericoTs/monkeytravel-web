/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { buildDestinationPhotos, findPlace, isUsablePhoto, isUsableView, pickImages, plainArtist, searchQueries, travelSectionImages, type CommonsFile, commonsPhotoId, commonsPhotoUrl, servedPhotoUrls, destinationPhotoUrls } from "./wikimedia";
import { readCredit } from "./wikimedia-credit";

/**
 * Which Commons photos may become a destination's cover or gallery: a free
 * licence, a landscape JPEG big enough for the hero, and a view of the place
 * rather than a map, a flag or an airport.
 */

// The real list of photos the site no longer shows names no one; these stand in for it.
vi.mock("./wikimedia-credit", async (importOriginal) => {
  const m = await importOriginal<typeof import("./wikimedia-credit")>();
  const { createHash } = await import("crypto");
  const withdrawnId = createHash("sha1").update("Withdrawn_view.jpg").digest("hex").slice(0, 20);
  const authors = new Set([m.authorKey("Withdrawn Author")]);
  return { ...m, withdrawnStandIn: (id: string, author: string) => (id === withdrawnId ? null : m.withdrawnStandIn(id, author, authors)) };
});

const file = (name: string, extra: Partial<CommonsFile> = {}): CommonsFile => ({
  name,
  width: 4000,
  height: 2600,
  mime: "image/jpeg",
  license: "CC BY-SA 4.0",
  artist: "A Photographer",
  restrictions: "",
  ...extra,
});

describe("isUsablePhoto", () => {
  it("takes a large landscape JPEG under a free licence", () => {
    for (const license of ["CC BY-SA 4.0", "CC BY 4.0", "CC0", "Public domain"]) {
      expect(isUsablePhoto(file("Cathedral Rock.jpg", { license })), license).toBe(true);
    }
  });

  it("leaves out portraits, small files, other formats and other licences", () => {
    expect(isUsablePhoto(file("Tower.jpg", { width: 2000, height: 3000 }))).toBe(false);
    expect(isUsablePhoto(file("Square.jpg", { width: 1000, height: 600 }))).toBe(false);
    expect(isUsablePhoto(file("Lisboa837.png", { mime: "image/png" }))).toBe(false);
    for (const license of ["Fair use", "CC BY 2.0", "CC BY-SA 3.0", "CC BY-SA 2.5"]) expect(isUsablePhoto(file("Poster.jpg", { license })), license).toBe(false);
    expect(isUsablePhoto(file("Logo.jpg", { restrictions: "trademarked" }))).toBe(false);
  });

  it("leaves out a photo the site no longer shows, by its file or by its author", () => {
    expect(isUsablePhoto(file("Withdrawn view.jpg"))).toBe(false);
    expect(isUsablePhoto(file("Cathedral Rock.jpg", { artist: "Withdrawn Author" }))).toBe(false);
    expect(isUsableView(file("Withdrawn view.jpg"), 500, 1)).toBe(false);
    expect(isUsablePhoto(file("Cathedral Rock.jpg"))).toBe(true);
  });

  it("leaves out an old picture of the place", () => {
    expect(isUsablePhoto(file("Piazza by a painter.jpg", { old: true }))).toBe(false);
    expect(isUsableView(file("Piazza by a painter.jpg", { old: true }), 500, 1)).toBe(false);
  });

  it("takes a square photo only when asked to, and a portrait never", () => {
    const square = file("Riesenrad.jpg", { width: 2560, height: 2560 });
    expect(isUsablePhoto(square, 1000)).toBe(false);
    expect(isUsableView(square, 1000, 1)).toBe(true);
    expect(isUsableView(file("Gallery.jpg", { width: 1200, height: 1600 }), 1000, 1)).toBe(false);
  });

  it("needs an author it can name under an attribution licence, not under public domain", () => {
    expect(isUsablePhoto(file("Manarola.jpg", { artist: "" }))).toBe(false);
    expect(isUsablePhoto(file("Manarola.jpg", { artist: "", license: "CC BY 4.0" }))).toBe(false);
    expect(isUsablePhoto(file("Sedona.jpg", { artist: "", license: "Public domain" }))).toBe(true);
    expect(isUsablePhoto(file("Sedona.jpg", { artist: "", license: "CC0" }))).toBe(true);
  });

  it("leaves out maps, flags and transport hubs, but not a word that merely contains one", () => {
    for (const name of ["Pombaline Baixa Lisbon map 1756.jpg", "Aeroporto Lisboa - panoramio.jpg", "Airport_in_Tivat.jpg", "2018 Medellín - buseta en la calle 45.jpg"]) {
      expect(isUsablePhoto(file(name)), name).toBe(false);
    }
    expect(isUsablePhoto(file("Maple Leaf Gardens.jpg"))).toBe(true);
  });
});

describe("travelSectionImages", () => {
  const wikitext = [
    "== Understand ==",
    "[[File:Lisboa - Vista Geral2.jpg|thumb|Lisbon]]",
    "== Get in ==",
    "[[File:Aeroporto Lisboa - panoramio.jpg|thumb|The airport]]",
    "== See ==",
    "=== Castles ===",
    "* {{see | name=São Jorge Castle | image=LisbonCastle.jpg | lat= }}",
    "[[Image:Belem_Tower.jpg|thumb]] and again [[File:LisbonCastle.jpg]]",
    "== Sleep ==",
    "[[File:Hotel lobby.jpg]]",
  ].join("\n");

  it("takes the See, Do and Understand sections, sub-sections included, in order", () => {
    expect(travelSectionImages(wikitext)).toEqual(["Lisboa - Vista Geral2.jpg", "LisbonCastle.jpg", "Belem_Tower.jpg"]);
  });

  it("leaves out the district map of a Districts section, but not its photos", () => {
    const districts = [
      "==Districts==",
      "{{Regionlist",
      "|region1name=[[Prague/Old Town and Josefov|Old Town and Josefov]]",
      "}}",
      "[[File:Prague_districts_en_wv.jpg|thumb|250px|Map of the neighbourhoods of Prague]]",
      "[[File:Korea-Seoul-Cheonggyecheon-2008-01.jpg|300px|thumb|[[Seoul/Jung#Q495437|Cheonggyecheon creek]] in central Seoul]]",
      "== Understand ==",
      "[[File:Prague skyline view.jpg|thumb|left|250px|View along the Vltava River]]",
    ].join("\n");
    expect(travelSectionImages(districts)).toEqual(["Korea-Seoul-Cheonggyecheon-2008-01.jpg", "Prague skyline view.jpg"]);
  });
});

describe("plainArtist", () => {
  it("reads the name out of Commons' HTML", () => {
    expect(plainArtist('<a href="//commons.wikimedia.org/wiki/User:X">Luis90f</a>')).toBe("Luis90f");
    expect(plainArtist("This image is a work by Mercy.\nWhen reusing, credit...")).toBe("Mercy");
    expect(plainArtist("Rich Niewiroski Jr.")).toBe("Rich Niewiroski Jr.");
  });

  it("drops what Commons puts around the name", () => {
    const cases: [string, string][] = [
      ['<a href="https://www.flickr.com/people/72746018@N00">Jean-Pierre Dalbéra</a> from Paris, France', "Jean-Pierre Dalbéra"],
      ['Photograph by <a href="//commons.wikimedia.org/wiki/User:Mike_Peel">Mike Peel</a> (<a href="https://www.mikepeel.net/">www.mikepeel.net</a>).', "Mike Peel"],
      ['Photo by <a href="//commons.wikimedia.org/wiki/User:Kmf164">User:Kmf164</a>.', "Kmf164"],
      [
        'The original uploader was <a href="https://en.wikipedia.org/wiki/ja:User:K._Takeda">K. Takeda</a> at <a href="https://en.wikipedia.org/wiki/ja:">Japanese Wikipedia</a>.',
        "K. Takeda",
      ],
      ['<a href="https://en.wikipedia.org/wiki/User:Jgera5">Jgera5</a> (<a href="https://en.wikipedia.org/wiki/User_talk:Jgera5">talk</a>) (<a href="https://en.wikipedia.org/wiki/Special:ListFiles/Jgera5">Uploads</a>)', "Jgera5"],
      ['<a href="//commons.wikimedia.org/wiki/User:Alno">AlNo</a> <a href="//commons.wikimedia.org/wiki/User_talk:Alno">(discuter/talk/hablar/falar)</a>', "AlNo"],
      ['<a href="//commons.wikimedia.org/wiki/User:%C5%A0J%C5%AF">ŠJů</a> (<a href="https://cs.wikipedia.org/wiki/User:%C5%A0J%C5%AF">cs:ŠJů</a>)', "ŠJů"],
      ['Miguel Vieira <a href="https://www.flickr.com/photos/miguelvieira/">[2]</a>', "Miguel Vieira"],
      ['<b><a href="//commons.wikimedia.org/wiki/User:Der_Wolf_im_Wald">Thomas Wolf</a></b>, <small><a href="http://www.foto-tw.de">www.foto-tw.de</a></small>', "Thomas Wolf"],
      ['Flickr user: Max Grabert <a href="https://www.flickr.com/people/maxgrabert/">https://www.flickr.com/people/maxgrabert/</a>', "Max Grabert"],
      ['Source: <a href="//commons.wikimedia.org/wiki/User:Godot13">User:Godot13</a> <br> Derivative: <a href="//commons.wikimedia.org/wiki/User:MathKnight">User:MathKnight</a>', "Godot13"],
      [
        '<ul><li><a href="//commons.wikimedia.org/wiki/File:Chicago_River_ferry.jpg">File:Chicago River ferry.jpg</a>: <a href="https://www.flickr.com/people/21532476@N00">John Picken</a></li>\n<li>derivative work: Georgfotoart</li></ul>',
        "John Picken",
      ],
      ["J. Miers - User: (WT-shared) Jtesla16 at wts wikivoyage", "J. Miers"],
      ['<a href="https://en.wikivoyage.org/wiki/User:(WT-en)_Fabz">(WT-en) Fabz</a> at <a href="https://en.wikivoyage.org/wiki/">English Wikivoyage</a>', "Fabz"],
      ['<p>. </p> The original uploader was <a href="https://en.wikipedia.org/wiki/User:Abdominator">Abdominator</a> at English Wikipedia.', "Abdominator"],
      ['<a href="//commons.wikimedia.org/wiki/Special:Contributions/Yuezhi_Huang">User:Yuezhi_Huang</a>', "Yuezhi Huang"],
      ["Fcb981 ; Eric Baetscher (attribution required)", "Fcb981; Eric Baetscher"],
      ["U.S. Air Force photo by Yasuo Osakabe", "Yasuo Osakabe"],
      [
        '<a href="https://en.wikipedia.org/wiki/User:Simisa">Simisa</a> (<a href="https://en.wikipedia.org/wiki/User_talk:Simisa">talk</a> · <a href="https://en.wikipedia.org/wiki/Special:Contributions/Simisa">contribs</a>)',
        "Simisa",
      ],
      ['w00kie / <a href="https://www.flickr.com/photos/w00kie/">https://www.flickr.com/photos/w00kie/</a>', "w00kie"],
      [
        '<p><b>Original: </b> <a href="https://www.flickr.com/people/150102727@N06">Nina R</a> from Africa\n</p>\n<small><b>Derivative work: </b> <a href="//commons.wikimedia.org/wiki/User:UnpetitproleX">UnpetitproleX</a></small>',
        "Nina R",
      ],
      ['<a href="https://en.wikipedia.org/wiki/User:Atlantacitizen">w:User:Atlantacitizen</a>', "Atlantacitizen"],
      ['<a href="https://de.wikipedia.org/wiki/Benutzer:Olbertz">Olbertz</a> 23:14, 21. Dez. 2010 (CET)', "Olbertz"],
      ["Pumuckel42 (Reinhard Wolf) at de:Wikipedia", "Pumuckel42 (Reinhard Wolf)"],
      ["Franz Richter (User:FRZ)", "Franz Richter (FRZ)"],
      ["Nicholas Even (own work)", "Nicholas Even"],
    ];
    for (const [html, name] of cases) expect(plainArtist(html)).toBe(name);
  });

  it("keeps what is part of the name", () => {
    expect(plainArtist('Marc Ryckaert (<a href="//commons.wikimedia.org/wiki/User:MJJR">MJJR</a>)')).toBe("Marc Ryckaert (MJJR)");
    expect(plainArtist('<a href="//commons.wikimedia.org/wiki/User:Mariordo">Mariordo (Mario Roberto Durán Ortiz)</a>')).toBe(
      "Mariordo (Mario Roberto Durán Ortiz)",
    );
    expect(plainArtist('Brady Smith; <a href="https://www.flickr.com/people/42034606@N05">Coconino National Forest</a>')).toBe(
      "Brady Smith; Coconino National Forest",
    );
    expect(plainArtist("Byron Smith")).toBe("Byron Smith");
    expect(plainArtist("16:9clue")).toBe("16:9clue");
  });

  it("takes the name out of an author's note, which can start on a later line", () => {
    const note =
      '<table class="toccolours">\n\n<tbody><tr>\n<td>This Photo was taken by A. B. Photographer . Feel free to use my photos, but please mention me as the author.</td></tr></tbody></table>';
    expect(plainArtist(note)).toBe("A. B. Photographer");
    expect(plainArtist("\n<span>Short Name</span>")).toBe("Short Name");
    expect(plainArtist("A very long note that never says who took the picture, only how it may be used.")).toBe("");
  });

  it("is empty when the field names nobody", () => {
    expect(plainArtist("No machine-readable author provided. Sudo assumed.")).toBe("");
    expect(plainArtist("")).toBe("");
    expect(plainArtist('<a href="https://www.flickr.com/photos/12345678@N00/">https://www.flickr.com/photos/12345678@N00/</a>')).toBe("");
  });

  it("names the profile when the field is only a link to it", () => {
    expect(plainArtist('<a href="https://www.flickr.com/photos/adam_jones/">https://www.flickr.com/photos/adam_jones/</a>')).toBe("adam_jones");
    expect(plainArtist('<a href="http://en.wikipedia.org/wiki/User:DeliDumrul">http://en.wikipedia.org/wiki/User:DeliDumrul</a>')).toBe("DeliDumrul");
  });
});

describe("a photo's served URLs", () => {
  const photo = file("Valletta St Johns square Malta 2014 3.jpg", { artist: "Karelj", license: "Public domain " });

  it("gives the same id as the copies already stored under it", () => {
    expect(commonsPhotoId("Valletta St Johns square Malta 2014 3.jpg")).toBe("85c8569d1e1b3bdad48b");
    expect(commonsPhotoId("Valletta_St_Johns_square_Malta_2014_3.jpg")).toBe("85c8569d1e1b3bdad48b");
  });

  it("gives one URL per width, with the credit attached", () => {
    expect(servedPhotoUrls(photo, [500, 960])).toEqual([
      "/api/images/wikimedia/85c8569d1e1b3bdad48b-500.jpg?a=Karelj&l=Public+domain&f=Valletta+St+Johns+square+Malta+2014+3.jpg",
      "/api/images/wikimedia/85c8569d1e1b3bdad48b-960.jpg?a=Karelj&l=Public+domain&f=Valletta+St+Johns+square+Malta+2014+3.jpg",
    ]);
  });

  it("keeps a large cover at 1920, a smaller one at 1280, and gives the gallery thumbnails", () => {
    const large = file("Large.jpg", { width: 1920 });
    const small = file("Small.jpg", { width: 1919 });
    expect(destinationPhotoUrls(large, []).cover).toContain("-1920.jpg");
    expect(destinationPhotoUrls(small, []).cover).toContain("-1280.jpg");
    const { gallery } = destinationPhotoUrls(large, [small, photo]);
    expect(gallery).toHaveLength(2);
    expect(gallery[0]).toContain("-330.jpg");
    expect(gallery[0]).toContain("f=Small.jpg");
    expect(gallery[1]).toContain("-330.jpg");
    expect(gallery[1]).toContain("f=Valletta");
  });

  it("asks Commons at the width wanted", () => {
    expect(commonsPhotoUrl("X.jpg", 330)).toContain("?width=330");
  });

  it("needs nothing from the network", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    servedPhotoUrls(photo, [330]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it.each([
    ["Cour Napoléon at night - Louvre.jpg", "Cour_Napol%C3%A9on_at_night_-_Louvre.jpg"],
    ["Natchez, MS, Convention Center IMG 6951.JPG", "Natchez%2C_MS%2C_Convention_Center_IMG_6951.JPG"],
    ["Guadeloupe (9).JPG", "Guadeloupe_(9).JPG"],
  ])("asks Commons for %s by its file link", (name, encoded) => {
    expect(commonsPhotoUrl(name, 960)).toBe(`https://commons.wikimedia.org/wiki/Special:FilePath/${encoded}?width=960`);
  });
});

describe("searchQueries", () => {
  it("searches the whole destination, then its first place", () => {
    expect(searchQueries("Medellín, Colombia")).toEqual(["Medellín, Colombia", "Medellín"]);
    expect(searchQueries("Tokyo, Kyoto & Hiroshima")).toEqual(["Tokyo, Kyoto & Hiroshima", "Tokyo"]);
    expect(searchQueries(" Bali ")).toEqual(["Bali"]);
  });
});

describe("pickImages", () => {
  it("covers with the Wikidata or lead image when usable, then fills the gallery", () => {
    const files = [file("Panorama.jpg"), file("Castle.jpg"), file("Square.jpg"), file("Bridge.jpg"), file("River.jpg"), file("Tram.jpg")];
    const picked = pickImages(files, (f) => f.name === "Panorama.jpg");
    expect(picked?.cover.name).toBe("Panorama.jpg");
    expect(picked?.gallery.map((f) => f.name)).toEqual(["Castle.jpg", "Square.jpg", "Bridge.jpg", "River.jpg"]);
  });

  it("covers with the first usable photo when the Wikidata image is not", () => {
    const picked = pickImages([file("Lisboa837.png", { mime: "image/png" }), file("Castle.jpg")], (f) => f.name === "Lisboa837.png");
    expect(picked?.cover.name).toBe("Castle.jpg");
    expect(picked?.gallery).toEqual([]);
  });

  it("is null with no usable photo", () => {
    expect(pickImages([file("Courthouse.jpg", { width: 1200, height: 1600 })], () => true)).toBeNull();
  });

  it("takes no photo too small for the hero as the cover, wherever it comes in the list", () => {
    const small = (name: string) => file(name, { width: 1100, height: 700 });
    expect(pickImages([small("Skyline.jpg")], () => true)).toBeNull();
    const picked = pickImages([small("Skyline.jpg"), file("Castle.jpg"), small("Harbour.jpg"), file("Bridge.jpg")], (f) => f.name === "Skyline.jpg");
    expect(picked?.cover.name).toBe("Castle.jpg");
    // A gallery tile is served 330 px wide: the smaller photos still make one.
    expect(picked?.gallery.map((f) => f.name)).toEqual(["Skyline.jpg", "Harbour.jpg", "Bridge.jpg"]);
  });

  it("takes a photo exactly as wide as the hero needs, and none a pixel under", () => {
    expect(pickImages([file("Exact.jpg", { width: 1280, height: 800 })], () => true)?.cover.name).toBe("Exact.jpg");
    expect(pickImages([file("Under.jpg", { width: 1279, height: 800 })], () => true)).toBeNull();
  });

  it("fills the gallery with photos as wide as its tiles are served, landscape and free as the cover", () => {
    const picked = pickImages(
      [
        file("Castle.jpg"),
        file("Exact tile.jpg", { width: 330, height: 220 }),
        file("Under tile.jpg", { width: 329, height: 200 }),
        file("Tall.jpg", { width: 800, height: 1200 }),
        file("Logo.jpg", { width: 800, height: 500, license: "All rights reserved" }),
      ],
      (f) => f.name === "Castle.jpg",
    );
    expect(picked?.gallery.map((f) => f.name)).toEqual(["Exact tile.jpg"]);
  });
});

describe("the place a destination names, for a trip", () => {
  // en.wikipedia's search for "Seul" (Portuguese for Seoul) puts a lake in Ontario first.
  const LAC_SEUL = { title: "Lac Seul", index: 1, pageprops: { wikibase_item: "Q1800817" }, coordinates: [{ lat: 50.33, lon: -92.25 }] };
  const SEOUL = { title: "Seoul", index: 2, pageprops: { wikibase_item: "Q8684" }, coordinates: [{ lat: 37.5667, lon: 126.9783 }], pageimage: "Seoul skyline.jpg" };
  const results: Record<string, unknown[]> = {};
  const signal = new AbortController().signal;
  const stubSearch = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const q = new URL(url).searchParams.get("gsrsearch") ?? "";
        return { ok: true, json: async () => ({ query: { pages: results[q] ?? [] } }) };
      }),
    );

  it("takes the first place with a point when nothing says where the trip is", async () => {
    results.Seul = [LAC_SEUL, SEOUL];
    stubSearch();
    expect(await findPlace("Seul", signal)).toMatchObject({ qid: "Q1800817", at: { lat: 50.33, lng: -92.25 } });
  });

  it("passes over a place of the same name far from the trip's stops", async () => {
    results.Seul = [LAC_SEUL, SEOUL];
    stubSearch();
    const near = { lat: 37.55, lng: 126.99, km: 12 };
    expect(await findPlace("Seul", signal, near)).toMatchObject({ qid: "Q8684", lead: "Seoul skyline.jpg", at: { lat: 37.5667, lng: 126.9783 } });
    // Nothing near: no place, so the caller's next source answers.
    results.Seul = [LAC_SEUL];
    expect(await findPlace("Seul", signal, near)).toBeNull();
  });

  it("reaches as far as the trip's own stops spread, and then some", async () => {
    // Busan & Seoul: the middle of the stops is between the two cities.
    const BUSAN = { title: "Busan", index: 1, pageprops: { wikibase_item: "Q16520" }, coordinates: [{ lat: 35.18, lon: 129.075 }] };
    results["Busan & Seoul, South Korea"] = [];
    results.Busan = [BUSAN];
    stubSearch();
    expect(await findPlace("Busan & Seoul, South Korea", signal, { lat: 36.4, lng: 128.0, km: 170 })).toMatchObject({ qid: "Q16520" });
  });
});

describe("a destination's photos, for a trip", () => {
  const signal = new AbortController().signal;

  it("say where the place they show is, so the stored copy can be checked against the next trip", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        const json =
          u.hostname === "en.wikipedia.org"
            ? { query: { pages: [{ title: "Seoul", index: 1, pageprops: { wikibase_item: "Q8684" }, coordinates: [{ lat: 37.5667, lon: 126.9783 }], pageimage: "Seoul skyline.jpg" }] } }
            : u.hostname === "www.wikidata.org"
              ? { entities: { Q8684: { claims: {} } } }
              : {
                  query: {
                    pages: [
                      {
                        title: "File:Seoul skyline.jpg",
                        imageinfo: [{ width: 4000, height: 2600, mime: "image/jpeg", extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "A Photographer" } } }],
                      },
                    ],
                  },
                };
        return { ok: true, json: async () => json };
      }),
    );
    const photos = await buildDestinationPhotos("Seoul", signal, { lat: 37.55, lng: 126.99, km: 12 });
    expect(photos?.cover).toContain("Seoul");
    expect(photos?.at).toEqual({ lat: 37.5667, lng: 126.9783 });
  });

  // Kuala Lumpur: its first Wikidata image is 564 px wide, its second a night skyline; the English article leads with a
  // street junction, and its travel guide shows a mall.
  const SMALL = "KL with Petronas Towers.jpg";
  const sizes: Record<string, [number, number]> = { [SMALL]: [564, 361], "KL dawn small.jpg": [900, 600], "Flag of KL.jpg": [1200, 600] };
  const asked: string[] = [];
  const stubWikis = (o: { images: string[]; lead?: string; leads?: Record<string, string>; guide?: string[]; down?: string[] }) => {
    asked.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        const p = u.searchParams;
        asked.push(u.hostname);
        if (o.down?.includes(u.hostname)) return { ok: false, status: 503, headers: new Headers(), json: async () => ({}) };
        const article = (image?: string) => ({ title: "Kuala Lumpur", index: 1, pageprops: { wikibase_item: "Q1865" }, coordinates: [{ lat: 3.1478, lon: 101.6953 }], ...(image ? { pageimage: image } : {}) });
        // Wikidata answers with the sites asked for only.
        const sites = (p.get("sitefilter") ?? "").split("|");
        const sitelinks = Object.fromEntries(
          [...(o.guide ? [["enwikivoyage", { title: "Kuala Lumpur" }]] : []), ...Object.keys(o.leads ?? {}).map((lang) => [`${lang}wiki`, { title: "Kuala Lumpur" }])].filter(
            ([site]) => sites.includes(site as string),
          ),
        );
        const json =
          u.hostname === "en.wikipedia.org"
            ? { query: { pages: [article(o.lead)] } }
            : u.hostname === "www.wikidata.org"
              ? { entities: { Q1865: { claims: { P18: o.images.map((value) => ({ mainsnak: { datavalue: { value } } })) }, sitelinks } } }
              : u.hostname === "en.wikivoyage.org"
                ? { parse: { wikitext: ["== See ==", ...(o.guide ?? []).map((n) => `[[File:${n}|thumb]]`)].join("\n") } }
                : u.hostname.endsWith(".wikipedia.org")
                  ? { query: { pages: [{ title: "Kuala Lumpur", ...(o.leads?.[u.hostname.split(".")[0]] ? { pageimage: o.leads[u.hostname.split(".")[0]] } : {}) }] } }
                  : {
                      query: {
                        pages: (p.get("titles") ?? "").split("|").map((title) => {
                          const [width, height] = sizes[title.replace(/^File:/, "")] ?? [4000, 2600];
                          return { title, imageinfo: [{ width, height, mime: "image/jpeg", extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "A Photographer" } } }] };
                        }),
                      },
                    };
        return { ok: true, json: async () => json };
      }),
    );
  };
  const coverOf = async () => readCredit((await buildDestinationPhotos("Kuala Lumpur", signal))?.cover)?.file;

  it("cover with any of the place's own Wikidata images before its article's lead or its travel guide's photos", async () => {
    stubWikis({ images: [SMALL, "KL skyline at night.jpg"], lead: "Bukit Bintang junction.jpg", leads: { de: "KL at dawn.jpg" }, guide: ["Pavilion mall.jpg"] });
    expect(await coverOf()).toBe("KL skyline at night.jpg");
    // When one of them is large, no other language's article is asked.
    expect(asked.filter((h) => h.endsWith(".wikipedia.org") && h !== "en.wikipedia.org")).toEqual([]);
  });

  it("try the lead photos of the place's articles in other languages only when none of its own is large", async () => {
    stubWikis({ images: [SMALL], lead: "KL dawn small.jpg", leads: { de: "Flag of KL.jpg", fr: "KL at dawn.jpg" }, guide: ["Pavilion mall.jpg"] });
    expect(await coverOf()).toBe("KL at dawn.jpg");
    expect(asked).toEqual(expect.arrayContaining(["de.wikipedia.org", "fr.wikipedia.org"]));
    // Two large ones: the German article's comes first, then the French, Spanish, Italian and Portuguese.
    stubWikis({ images: [SMALL], leads: { pt: "KL pt.jpg", fr: "KL fr.jpg", de: "KL de.jpg" }, guide: ["Pavilion mall.jpg"] });
    expect(await coverOf()).toBe("KL de.jpg");
    expect(asked.filter((h) => h.endsWith(".wikipedia.org") && h !== "en.wikipedia.org")).toEqual(["de.wikipedia.org", "fr.wikipedia.org", "pt.wikipedia.org"]);
    // Nothing large among them either: the travel guide's photo, as before.
    stubWikis({ images: [SMALL], leads: { de: "Flag of KL.jpg" }, guide: ["Pavilion mall.jpg"] });
    expect(await coverOf()).toBe("Pavilion mall.jpg");
  });

  it("pass over an article in another language that can't be read, and ask the next", async () => {
    stubWikis({ images: [SMALL], leads: { de: "KL de.jpg", fr: "KL at dawn.jpg" }, guide: ["Pavilion mall.jpg"], down: ["de.wikipedia.org"] });
    expect(await coverOf()).toBe("KL at dawn.jpg");
  });

  it("look each photo up once, though two articles or the travel guide lead with the same one", async () => {
    stubWikis({ images: [SMALL], leads: { de: "KL at dawn.jpg", fr: "KL_at_dawn.jpg", es: "Pavilion mall.jpg" }, guide: ["Pavilion mall.jpg", "Petaling Street.jpg"] });
    const photos = await buildDestinationPhotos("Kuala Lumpur", signal);
    expect(readCredit(photos?.cover)?.file).toBe("KL at dawn.jpg");
    // The small Wikidata image too small for the hero is still a tile.
    expect(photos?.gallery.map((g) => readCredit(g)?.file)).toEqual([SMALL, "Pavilion mall.jpg", "Petaling Street.jpg"]);
  });

  it("may show a place past the stops' own spread, a region's middle for one of its towns", async () => {
    // The Algarve's point is about 60 km from a trip whose stops are all around Lagos.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ query: { pages: [{ title: "Algarve", index: 1, pageprops: { wikibase_item: "Q159457" }, coordinates: [{ lat: 37.25, lon: -8.15 }] }] } }),
      })),
    );
    expect(await findPlace("Algarve", signal, { lat: 37.1, lng: -8.67, km: 10 })).toMatchObject({ qid: "Q159457" });
  });
});
