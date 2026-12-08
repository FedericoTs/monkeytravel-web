import { describe, expect, it } from "vitest";
import { whatsOn } from "./whats-on";

/**
 * Told only the season, a December plan for Prague or Munich could leave out
 * the Christmas markets: the plan is told what is on, where and when.
 */

const PRAGUE = { lat: 50.0755, lng: 14.4378 };
const LISBON = { lat: 38.7223, lng: -9.1393 };
const HELSINKI = { lat: 60.1699, lng: 24.9384 };
const BANGKOK = { lat: 13.7563, lng: 100.5018 };
const NEW_YORK = { lat: 40.7128, lng: -74.006 };
const ISTANBUL = { lat: 41.0082, lng: 28.9784 };
const REYKJAVIK = { lat: 64.1466, lng: -21.9426 };
const SEOUL = { lat: 37.5665, lng: 126.978 };

const MARKETS = /Christmas markets are open/;
const AFTER = /Most Christmas markets close on 23 or 24 December/;
const NEW_YEAR = /^31 December is New Year's Eve: .*from about 23:00 to 00:30, as a stop of type 'event'/;
const SYDNEY = { lat: -33.8688, lng: 151.2093 };

const at = (lat: number, lng: number) => ({ lat, lng });
const RIO = at(-22.9068, -43.1729);
const SALVADOR = at(-12.9777, -38.5016);
const ORURO = at(-17.9647, -67.106);
const VENICE = at(45.4408, 12.3155);
const VIAREGGIO = at(43.8657, 10.2513);
const IVREA = at(45.4667, 7.8761);
const NICE = at(43.7102, 7.262);
const TENERIFE = at(28.4636, -16.2518);
const BASEL = at(47.5596, 7.5886);
const HONG_KONG = at(22.3193, 114.1694);
const HANOI = at(21.0278, 105.8342);
const SINGAPORE = at(1.3521, 103.8198);
const LONDON = at(51.5074, -0.1278);
const SAN_FRANCISCO = at(37.7749, -122.4194);
/** The city a carnival line names, one per line. */
const carnivalsIn = (p: { lat: number; lng: number }, start: string, end: string) => whatsOn(p, start, end).map((l) => /^It is carnival in ([^:]+):/.exec(l)?.[1]);
const LUNAR = /^Lunar New Year: the eve is Friday 5 February 2027 and New Year's Day is Saturday 6 February/;
const SEOLLAL = /^Seollal, the Korean Lunar New Year, is Sunday 7 February 2027/;

describe("whatsOn", () => {
  it("tells a December trip in Europe that the Christmas markets are open", () => {
    const lines = whatsOn(PRAGUE, "2026-12-08", "2026-12-12");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(MARKETS);
    expect(lines[0]).toContain("in the evening");
    expect(whatsOn(LISBON, "2026-12-01", "2026-12-03")[0]).toMatch(MARKETS);
    expect(whatsOn(HELSINKI, "2026-12-01", "2026-12-03")[0]).toMatch(MARKETS);
  });

  it("is on from 21 November to 23 December, whichever days of it the trip covers", () => {
    expect(whatsOn(PRAGUE, "2026-11-16", "2026-11-20")).toEqual([]);
    expect(whatsOn(PRAGUE, "2026-11-20", "2026-11-21")[0]).toMatch(MARKETS);
    expect(whatsOn(PRAGUE, "2026-12-23", "2026-12-23")).toHaveLength(1);
    expect(whatsOn(PRAGUE, "2026-11-01", "2026-12-31")).toEqual([
      expect.stringMatching(MARKETS),
      expect.stringMatching(AFTER),
      expect.stringMatching(NEW_YEAR),
    ]);
  });

  it("warns that most close at Christmas, from 24 December to 6 January", () => {
    expect(whatsOn(PRAGUE, "2026-12-24", "2026-12-26")).toEqual([expect.stringMatching(AFTER)]);
    expect(whatsOn(PRAGUE, "2027-01-02", "2027-01-05")).toEqual([expect.stringMatching(AFTER)]);
    expect(whatsOn(PRAGUE, "2027-01-06", "2027-01-06")).toEqual([expect.stringMatching(AFTER)]);
    expect(whatsOn(PRAGUE, "2027-01-07", "2027-01-10")).toEqual([]);
    const across = whatsOn(PRAGUE, "2026-12-20", "2026-12-28");
    expect(across).toHaveLength(2);
    expect(across[0]).toMatch(MARKETS);
    expect(across[1]).toMatch(AFTER);
  });

  it("tells a trip over 31 December, anywhere, to see the New Year in where the place celebrates it", () => {
    expect(whatsOn(BANGKOK, "2026-12-29", "2027-01-02")).toEqual([expect.stringMatching(NEW_YEAR)]);
    expect(whatsOn(SYDNEY, "2026-12-31", "2026-12-31")).toEqual([expect.stringMatching(NEW_YEAR)]);
    expect(whatsOn(NEW_YORK, "2027-12-30", "2028-01-01")).toEqual([expect.stringMatching(NEW_YEAR)]);
    expect(whatsOn(PRAGUE, "2026-12-28", "2027-01-02")).toEqual([expect.stringMatching(AFTER), expect.stringMatching(NEW_YEAR)]);
    // The dinner before it is booked ahead, and the next morning starts late.
    expect(whatsOn(SEOUL, "2026-12-31", "2027-01-01")[0]).toMatch(/after dinner.*book ahead.*1 January starts late/);
  });

  it("says nothing of New Year's Eve to a trip that ends before it or starts after it", () => {
    expect(whatsOn(BANGKOK, "2026-12-27", "2026-12-30")).toEqual([]);
    expect(whatsOn(BANGKOK, "2027-01-01", "2027-01-04")).toEqual([]);
  });

  it("holds in any year", () => {
    expect(whatsOn(PRAGUE, "2027-12-05", "2027-12-08")[0]).toMatch(MARKETS);
    expect(whatsOn(PRAGUE, "2028-01-03", "2028-01-04")).toEqual([expect.stringMatching(AFTER)]);
  });

  it("says nothing outside Europe, or at its edges where it isn't the custom", () => {
    expect(whatsOn(BANGKOK, "2026-12-08", "2026-12-12")).toEqual([]);
    expect(whatsOn(NEW_YORK, "2026-12-08", "2026-12-12")).toEqual([]);
    expect(whatsOn(ISTANBUL, "2026-12-08", "2026-12-12")).toEqual([]);
    expect(whatsOn(REYKJAVIK, "2026-12-08", "2026-12-12")).toEqual([]);
    expect(whatsOn({ lat: 55.7558, lng: 37.6173 }, "2026-12-08", "2026-12-12")).toEqual([]); // Moscow
  });

  it("tells Europe's southern edges from the coasts facing them", () => {
    const december = (p: { lat: number; lng: number }) => whatsOn(p, "2026-12-08", "2026-12-12").length;
    expect(december({ lat: 36.7213, lng: -4.4214 })).toBe(1); // Málaga
    expect(december({ lat: 38.1157, lng: 13.3615 })).toBe(1); // Palermo
    expect(december({ lat: 44.4268, lng: 26.1025 })).toBe(1); // Bucharest
    expect(december({ lat: 36.8065, lng: 10.1815 })).toBe(0); // Tunis
    expect(december({ lat: 36.7538, lng: 3.0588 })).toBe(0); // Algiers
    expect(december({ lat: 35.7595, lng: -5.834 })).toBe(0); // Tangier
    expect(december({ lat: 38.4237, lng: 27.1428 })).toBe(0); // Izmir
  });

  // Told only the season, a Seoul plan across the bloom could leave it out; plans for Japan and Washington DC in
  // the season already visit their blossom, so they get no line.
  it("tells a trip to Korea in cherry blossom season the averages and what to plan", () => {
    const seoul = whatsOn(SEOUL, "2027-03-30", "2027-04-12");
    expect(seoul).toHaveLength(1);
    expect(seoul[0]).toMatch(/^Cherry blossom season in Seoul: in an average year the trees first flower on 8 April and are in full bloom on 10 April/);
    expect(seoul[0]).toContain("don't promise blossom before the first flowers");
    // Jinhae, in Changwon, takes the south coast's line.
    expect(whatsOn({ lat: 35.1495, lng: 128.6894 }, "2027-03-28", "2027-03-31")).toEqual([expect.stringMatching(/Jinhae/)]);
    expect(whatsOn({ lat: 35.8562, lng: 129.2247 }, "2027-04-01", "2027-04-04")).toEqual([expect.stringMatching(/in Gyeongju/)]);
    expect(whatsOn({ lat: 35.6762, lng: 139.6503 }, "2027-03-28", "2027-04-02")).toEqual([]); // Tokyo
    expect(whatsOn({ lat: 38.9072, lng: -77.0369 }, "2027-03-25", "2027-03-28")).toEqual([]); // Washington DC
  });

  it("is on from two weeks before the first flowers to ten days after full bloom", () => {
    expect(whatsOn(SEOUL, "2027-03-20", "2027-03-24")).toEqual([]);
    expect(whatsOn(SEOUL, "2027-03-24", "2027-03-25")).toHaveLength(1);
    expect(whatsOn(SEOUL, "2027-04-20", "2027-04-22")).toHaveLength(1);
    expect(whatsOn(SEOUL, "2027-04-21", "2027-04-25")).toEqual([]);
  });

  it("names one year's dates only in that year", () => {
    expect(whatsOn(SEOUL, "2028-04-05", "2028-04-08")).toEqual([]);
  });

  it("holds the blossom to its own city", () => {
    expect(whatsOn({ lat: 35.1796, lng: 129.0756 }, "2027-03-28", "2027-03-31")).toEqual([expect.stringMatching(/Busan/)]);
    expect(whatsOn({ lat: 38.7223, lng: -9.1393 }, "2027-03-28", "2027-04-02")).toEqual([]);
    expect(whatsOn({ lat: 13.7563, lng: 100.5018 }, "2027-03-28", "2027-04-02")).toEqual([]);
  });

  // Carnival moves every year and the season's holidays leave moving feasts out: a plan for Rio on carnival weekend
  // was an ordinary sightseeing day.
  it("tells a trip on a carnival's 2027 days its programme and how to plan around it", () => {
    const rio = whatsOn(RIO, "2027-02-06", "2027-02-09");
    expect(rio).toEqual([expect.stringMatching(/^It is carnival in Rio de Janeiro: at the Sambadrome .*Special Group, four a night, on Sunday 7, Monday 8 and Tuesday 9/)]);
    expect(rio[0]).toContain("stops of type 'event' on their own days and at the times they happen");
    // An evening parade comes after dinner, not listed before it.
    expect(rio[0]).toContain("in time order among that day's stops: on a night with an evening parade, dinner comes before it");
    expect(rio[0]).toContain("book ahead");
    // Tuesday is the Special Group's third night: a plan called it the Champions' Parade, which comes the Saturday after.
    expect(rio[0]).toContain("each called what this line calls it");
    expect(rio[0]).toContain("the Champions' Parade is not one of these nights but the Saturday after, the 13th");
  });

  it("names each carnival city's own programme", () => {
    expect(carnivalsIn(SALVADOR, "2027-02-04", "2027-02-04")).toEqual(["Salvador"]);
    expect(carnivalsIn(at(-8.0089, -34.8553), "2027-02-06", "2027-02-06")).toEqual(["Recife and Olinda"]); // Olinda
    expect(carnivalsIn(at(10.6549, -61.5019), "2027-02-08", "2027-02-08")).toEqual(["Port of Spain"]);
    expect(carnivalsIn(at(10.9685, -74.7813), "2027-02-06", "2027-02-06")).toEqual(["Barranquilla"]);
    expect(carnivalsIn(ORURO, "2027-02-06", "2027-02-06")).toEqual(["Oruro"]);
    expect(carnivalsIn(at(29.9511, -90.0715), "2027-02-09", "2027-02-09")).toEqual(["New Orleans"]);
    expect(carnivalsIn(VENICE, "2027-02-09", "2027-02-09")).toEqual(["Venice"]);
    expect(carnivalsIn(VIAREGGIO, "2027-02-14", "2027-02-14")).toEqual(["Viareggio"]);
    expect(carnivalsIn(IVREA, "2027-02-07", "2027-02-07")).toEqual(["Ivrea"]);
    expect(carnivalsIn(NICE, "2027-02-20", "2027-02-20")).toEqual(["Nice"]);
    expect(carnivalsIn(TENERIFE, "2027-02-23", "2027-02-23")).toEqual(["Santa Cruz de Tenerife"]);
    expect(carnivalsIn(at(36.5271, -6.2886), "2027-02-05", "2027-02-05")).toEqual(["Cádiz"]);
    expect(carnivalsIn(at(50.9375, 6.9603), "2027-02-08", "2027-02-08")).toEqual(["Cologne"]);
    expect(carnivalsIn(at(50.4114, 4.1655), "2027-02-09", "2027-02-09")).toEqual(["Binche"]);
    expect(carnivalsIn(BASEL, "2027-02-15", "2027-02-15")).toEqual(["Basel"]);
    // Where 2027's programme isn't out, the line says so.
    expect(whatsOn(ORURO, "2027-02-06", "2027-02-07")[0]).toContain("the programme isn't out, so its stop's tips say to confirm the day");
    expect(whatsOn(VENICE, "2027-02-06", "2027-02-07")[0]).toContain("rather than a named show or ball");
  });

  it("is on for each carnival's own days", () => {
    // Rio: from the Série Ouro's Friday to carnival Tuesday, and again for the Champions' Parade.
    expect(whatsOn(RIO, "2027-02-04", "2027-02-04")).toEqual([]);
    expect(whatsOn(RIO, "2027-02-05", "2027-02-05")).toHaveLength(1);
    expect(whatsOn(RIO, "2027-02-10", "2027-02-12")).toEqual([]);
    expect(whatsOn(RIO, "2027-02-13", "2027-02-13")).toEqual([expect.stringMatching(/the Champions' Parade on the night of Saturday 13 February 2027/)]);
    expect(whatsOn(RIO, "2027-02-06", "2027-02-14")).toHaveLength(2);
    // Salvador closes with the Arrastão on Ash Wednesday, and Ivrea eats its polenta then.
    expect(whatsOn(SALVADOR, "2027-02-10", "2027-02-10")).toHaveLength(1);
    expect(whatsOn(SALVADOR, "2027-02-11", "2027-02-12")).toEqual([]);
    expect(whatsOn(IVREA, "2027-02-10", "2027-02-10")).toHaveLength(1);
    expect(whatsOn(IVREA, "2027-02-11", "2027-02-11")).toEqual([]);
    // Venice from 23 January; Viareggio's floats from 30 January to 20 February.
    expect(whatsOn(VENICE, "2027-01-20", "2027-01-22")).toEqual([]);
    expect(whatsOn(VENICE, "2027-01-23", "2027-01-24")).toHaveLength(1);
    expect(whatsOn(VENICE, "2027-02-10", "2027-02-12")).toEqual([]);
    expect(whatsOn(VIAREGGIO, "2027-01-29", "2027-01-29")).toEqual([]);
    expect(whatsOn(VIAREGGIO, "2027-01-30", "2027-01-30")).toHaveLength(1);
    expect(whatsOn(VIAREGGIO, "2027-02-20", "2027-02-20")).toHaveLength(1);
    expect(whatsOn(VIAREGGIO, "2027-02-21", "2027-02-22")).toEqual([]);
    // Oruro's Entrada only on its two expected days.
    expect(whatsOn(ORURO, "2027-02-05", "2027-02-05")).toEqual([]);
    expect(whatsOn(ORURO, "2027-02-08", "2027-02-09")).toEqual([]);
    // Basel, Nice and Tenerife run after Ash Wednesday, not on carnival weekend.
    expect(whatsOn(BASEL, "2027-02-06", "2027-02-10")).toEqual([]);
    expect(whatsOn(BASEL, "2027-02-14", "2027-02-14")).toHaveLength(1);
    expect(whatsOn(BASEL, "2027-02-18", "2027-02-20")).toEqual([]);
    expect(whatsOn(NICE, "2027-02-06", "2027-02-12")).toEqual([]);
    expect(whatsOn(NICE, "2027-02-27", "2027-02-28")).toHaveLength(1);
    expect(whatsOn(NICE, "2027-02-28", "2027-03-02")).toEqual([]);
    expect(whatsOn(TENERIFE, "2027-02-06", "2027-02-09")).toEqual([]);
    expect(whatsOn(TENERIFE, "2027-02-17", "2027-02-17")).toHaveLength(1);
  });

  it("says nothing of carnival where we have no checked programme, or in another year", () => {
    expect(whatsOn(LISBON, "2027-02-06", "2027-02-09")).toEqual([]);
    expect(whatsOn(at(45.4642, 9.19), "2027-02-06", "2027-02-09")).toEqual([]); // Milan
    expect(whatsOn(at(-23.5505, -46.6333), "2027-02-06", "2027-02-09")).toEqual([]); // São Paulo
    expect(whatsOn(at(50.7374, 7.0982), "2027-02-08", "2027-02-08")).toEqual([]); // Bonn, next to Cologne
    expect(whatsOn(RIO, "2028-02-26", "2028-02-29")).toEqual([]); // carnival 2028's own days
    expect(whatsOn(RIO, "2028-02-06", "2028-02-09")).toEqual([]);
  });

  // Told only the season, a Seoul plan on Seollal sent people to a museum shut that day, and a Hội An plan on Tết had
  // neither the celebration nor the closures.
  it("tells a trip over Lunar New Year 2027 where it shuts much of the place", () => {
    const places = {
      "Hong Kong": HONG_KONG,
      Macau: at(22.1987, 113.5439),
      Taipei: at(25.033, 121.5654),
      Singapore: SINGAPORE,
      Penang: at(5.4141, 100.3288),
      Kuching: at(1.5535, 110.3593),
      Beijing: at(39.9042, 116.4074),
      Chengdu: at(30.5728, 104.0668),
      Hanoi: HANOI,
      "Ha Long": at(20.9517, 107.0802),
      "Sa Pa": at(22.3364, 103.8438),
      Vinh: at(18.6796, 105.6813),
      "Đồng Hới": at(17.4689, 106.6223),
      "Hội An": at(15.8801, 108.338),
      "Ho Chi Minh City": at(10.8231, 106.6297),
      "Phú Quốc": at(10.2167, 103.9667),
      // The zone data puts these in Laos or Cambodia.
      "Điện Biên Phủ": at(21.3856, 103.0169),
      "Khe Sanh": at(16.6216, 106.7307),
      "Tây Ninh": at(11.31, 106.0983),
      "Hà Tiên": at(10.3833, 104.4875),
    };
    for (const [name, p] of Object.entries(places)) {
      expect(whatsOn(p, "2027-02-05", "2027-02-07").filter((l) => LUNAR.test(l)), name).toHaveLength(1);
    }
    const line = whatsOn(HANOI, "2027-02-05", "2027-02-06")[0];
    expect(line).toContain("stops of type 'event' at their times");
    // The eve is spent with family; the fairs and parades start the next day.
    expect(line).toContain("The eve is a family evening");
    expect(line).toContain("Temple fairs, lion dances, parades and fireworks are from New Year's Day");
    expect(line).toContain("places that stay open (hotel restaurants, malls, big chains)");
    expect(line).toContain("sell out over the whole holiday week");
  });

  it("leaves out the neighbours where it doesn't shut the place", () => {
    const places = {
      Bangkok: BANGKOK,
      "Chiang Rai": at(19.9105, 99.8406),
      Nan: at(18.7756, 100.773),
      "Nong Khai": at(17.8783, 102.742),
      "Bueng Kan": at(18.3609, 103.6466),
      "Nakhon Phanom": at(17.4108, 104.7784),
      Vientiane: at(17.9757, 102.6331),
      "Luang Prabang": at(19.8856, 102.1347),
      "Sam Neua": at(20.4156, 104.0496),
      Sepon: at(16.6967, 106.2259),
      "Siem Reap": at(13.3633, 103.8564),
      Kampot: at(10.5942, 104.164),
      Kep: at(10.4829, 104.3167),
      "Koh Tonsay": at(10.43, 104.31),
      Tokyo: at(35.6762, 139.6503),
      Jakarta: at(-6.2088, 106.8456),
    };
    for (const [name, p] of Object.entries(places)) {
      expect(whatsOn(p, "2027-02-05", "2027-02-07"), name).toEqual([]);
    }
  });

  it("is on from the day before the eve to the fourth day, in 2027 only", () => {
    expect(whatsOn(HONG_KONG, "2027-02-03", "2027-02-03")).toEqual([]);
    expect(whatsOn(HONG_KONG, "2027-02-04", "2027-02-04")).toEqual([expect.stringMatching(LUNAR)]);
    expect(whatsOn(HANOI, "2027-02-09", "2027-02-09")).toEqual([expect.stringMatching(LUNAR)]);
    expect(whatsOn(HANOI, "2027-02-10", "2027-02-14")).toEqual([]);
    expect(whatsOn(HANOI, "2028-01-24", "2028-01-28")).toEqual([]); // 2028's falls on 26 January
  });

  it("tells a trip to Korea over Seollal, a day later, and not the Lunar New Year line", () => {
    const seoul = whatsOn(SEOUL, "2027-02-06", "2027-02-09");
    expect(seoul).toEqual([expect.stringMatching(SEOLLAL)]);
    expect(seoul[0]).toContain("6 to 9 February are public holidays");
    expect(whatsOn(at(35.1796, 129.0756), "2027-02-07", "2027-02-07")).toEqual([expect.stringMatching(SEOLLAL)]); // Busan
    expect(whatsOn(at(33.4996, 126.5312), "2027-02-07", "2027-02-07")).toEqual([expect.stringMatching(SEOLLAL)]); // Jeju
    expect(whatsOn(SEOUL, "2027-02-04", "2027-02-04")).toEqual([]);
    expect(whatsOn(SEOUL, "2027-02-05", "2027-02-05")).toEqual([expect.stringMatching(SEOLLAL)]);
    expect(whatsOn(SEOUL, "2027-02-10", "2027-02-12")).toEqual([]);
    expect(whatsOn(SEOUL, "2028-01-25", "2028-01-28")).toEqual([]);
  });

  it("tells a trip a city's own Lunar New Year events, in Asia and beyond", () => {
    const hongKong = whatsOn(HONG_KONG, "2027-02-05", "2027-02-08");
    expect(hongKong).toEqual([expect.stringMatching(LUNAR), expect.stringMatching(/^In Hong Kong, the Lunar New Year race day is a day meeting at Sha Tin on Monday 8 February 2027/)]);
    // The parade and fireworks nights aren't announced.
    expect(hongKong[1]).toContain("a tip to check the date");
    // Shenzhen, over the border, keeps the holiday and not Hong Kong's race day.
    expect(whatsOn(at(22.5431, 114.0579), "2027-02-05", "2027-02-08")).toEqual([expect.stringMatching(LUNAR)]);
    expect(whatsOn(SINGAPORE, "2027-02-19", "2027-02-21")).toEqual([expect.stringMatching(/^Chingay, Singapore's Lunar New Year street parade, is on 19 and 20 February 2027/)]);
    expect(whatsOn(LONDON, "2027-02-06", "2027-02-08")).toEqual([expect.stringMatching(/^Lunar New Year in London: Chinatown's celebration is on Sunday 7 February 2027/)]);
    expect(whatsOn(LONDON, "2027-02-08", "2027-02-09")).toEqual([]);
    expect(whatsOn(NEW_YORK, "2027-02-05", "2027-02-07")).toEqual([expect.stringMatching(/Firecracker Ceremony and Cultural Festival is on Saturday 6 February 2027/)]);
    expect(whatsOn(NEW_YORK, "2027-02-06", "2027-02-21")).toHaveLength(2);
    expect(whatsOn(NEW_YORK, "2027-02-07", "2027-02-20")).toEqual([]);
    expect(whatsOn(SAN_FRANCISCO, "2027-02-19", "2027-02-21")).toEqual([expect.stringMatching(/night parade steps off at 17:15 on Saturday 20 February 2027/)]);
    expect(whatsOn(SYDNEY, "2027-02-10", "2027-02-12")).toEqual([expect.stringMatching(/^Lunar New Year in Sydney: .*from 6 to 20 February 2027/)]);
    expect(whatsOn(SYDNEY, "2027-02-21", "2027-02-23")).toEqual([]);
  });

  it("says nothing when the place or the dates aren't known", () => {
    expect(whatsOn(null, "2026-12-08", "2026-12-12")).toEqual([]);
    expect(whatsOn(PRAGUE, "8 December", "2026-12-12")).toEqual([]);
    expect(whatsOn(PRAGUE, "2026-12-12", "2026-12-08")).toEqual([]);
    expect(whatsOn(PRAGUE, undefined, undefined)).toEqual([]);
  });
});
