import { describe, expect, it } from "vitest";
import { festiveMarketsOpen, inFestiveSeason, isFestiveMarket } from "./festive-markets";

describe("isFestiveMarket", () => {
  it.each([
    "Wiener Christkindlmarkt",
    "Christkindlesmarkt Nürnberg",
    "Christmas Market at Rathausplatz",
    "Hyde Park Winter Wonderland",
    "Xmas market on the square",
    "Weihnachtsmarkt am Gendarmenmarkt",
    "Dresdner Striezelmarkt Weihnachtsmärkte",
    "Adventmarkt am Spittelberg",
    "Mercatini di Natale di Bolzano",
    "Mercatini natalizi",
    "Mercatino natalizio di Trento",
    "Mercado de Navidad de la Plaza Mayor",
    "Mercadillo navideño",
    "Feira de Natal",
    "Mercado de Natal do Rossio",
    "Marché de Noël de Strasbourg",
    "Vianočné trhy na Hlavnom námestí",
    "Vánoční trhy na Staroměstském náměstí",
    "Karácsonyi vásár a Vörösmarty téren",
    "Kerstmarkt Valkenburg",
    "Tivoli julemarked",
    "Julmarknad på Skansen",
    "Jarmark Bożonarodzeniowy",
  ])("knows a Christmas market or winter fair: %s", (name) => {
    expect(isFestiveMarket(name)).toBe(true);
  });

  it.each(["Naschmarkt", "Mercato di Testaccio", "Mercado de San Miguel", "Christmas Island", "Museum of Christmas Ornaments", "Borough Market", "Mercado da Ribeira"])(
    "leaves any other place to the closing question: %s",
    (name) => {
      expect(isFestiveMarket(name)).toBe(false);
    }
  );
});

describe("inFestiveSeason", () => {
  it.each([
    ["2026-11-26", false],
    ["2026-11-27", true],
    ["2026-12-05", true],
    ["2026-12-19", true],
    ["2026-12-22", true],
    ["2026-12-23", false],
    ["2026-12-25", false],
    ["2027-01-06", false],
    ["2027-12-01", true],
    ["not a date", false],
    ["2026-12-1", false],
  ])("%s is in the weeks nearly every market is open: %s", (date, inSeason) => {
    expect(inFestiveSeason(date as string)).toBe(inSeason);
  });
});

describe("festiveMarketsOpen", () => {
  it("drops a market's weekly closing days and its shut dates in season, keeping its shut dates after it and every other place's answer", () => {
    const answer = {
      closings: new Map([
        ["mercatini natalizi", ["Sunday" as const]],
        ["naschmarkt", ["Sunday" as const]],
      ]),
      shutDates: new Map([
        ["mercatini natalizi", ["2026-12-08", "2026-12-25"]],
        ["albertina", ["2026-12-25"]],
      ]),
      costUsd: 0.0004,
    };
    const open = festiveMarketsOpen(answer);
    expect([...open.closings]).toEqual([["naschmarkt", ["Sunday"]]]);
    expect([...open.shutDates]).toEqual([
      ["mercatini natalizi", ["2026-12-25"]],
      ["albertina", ["2026-12-25"]],
    ]);
    expect(open.costUsd).toBe(0.0004);
    expect(answer.closings.get("mercatini natalizi")).toEqual(["Sunday"]);
  });

  it("gives the answer back as it was when it holds no market", () => {
    const answer = { closings: new Map([["albertina", ["Monday" as const]]]), shutDates: new Map(), costUsd: 0 };
    expect(festiveMarketsOpen(answer)).toBe(answer);
  });

  it("forgets a market whose only shut dates were in season", () => {
    const answer = { closings: new Map(), shutDates: new Map([["christmas market", ["2026-12-06"]]]), costUsd: 0 };
    expect([...festiveMarketsOpen(answer).shutDates]).toEqual([]);
  });
});
