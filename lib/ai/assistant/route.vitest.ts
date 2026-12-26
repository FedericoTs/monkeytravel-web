/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { daysAlong, leftOutUnnamed, mayTellRoute, namedIn, orderTold, planRoute, readRoute, routeEndDate, routeLabel, routeRows } from "./route";

const stop = (name: string, days: number, country = "Portugal") => ({ name, country, days });

describe("readRoute: a route the page can plan", () => {
  const current = [{ name: "Lisboa", days: 7 }, { name: "Porto", days: 7 }];

  // Asked for more days ("add a week in Évora"), the trip may grow up to `longest`, never shrink.
  it("takes a longer route up to the longest the trip may be, when it may grow", () => {
    const longer = [stop("Lisboa", 7), stop("Évora", 7), stop("Porto", 7)];
    expect(readRoute(longer, 14, current, { longest: 21 })).toEqual(longer);
    expect(readRoute(longer, 14, current)).toEqual([]);
    expect(readRoute([stop("Lisboa", 8), stop("Évora", 7), stop("Porto", 7)], 14, current, { longest: 21 })).toEqual([]);
    expect(readRoute([stop("Lisboa", 6), stop("Porto", 7)], 14, current, { longest: 21 })).toEqual([]);
    // The same length still reads, as a route for the same dates.
    expect(readRoute([stop("Lisboa", 4), stop("Porto", 10)], 14, current, { longest: 21 })).toEqual([stop("Lisboa", 4), stop("Porto", 10)]);
  });

  // Asked for fewer days ("one night less in Lisbon"), the trip may shrink down to `shortest`, never grow.
  it("takes a shorter route down to the shortest the trip may be, when it may shrink", () => {
    const shorter = [stop("Lisboa", 6), stop("Porto", 7)];
    expect(readRoute(shorter, 14, current, { shortest: 2 })).toEqual(shorter);
    expect(readRoute(shorter, 14, current)).toEqual([]);
    expect(readRoute(shorter, 14, current, { shortest: 14 })).toEqual([]);
    expect(readRoute([stop("Lisboa", 6), stop("Porto", 7)], 14, current, { shortest: 13 })).toEqual(shorter);
    expect(readRoute([stop("Lisboa", 5), stop("Porto", 7)], 14, current, { shortest: 13 })).toEqual([]);
    expect(readRoute([stop("Lisboa", 8), stop("Porto", 7)], 14, current, { shortest: 2 })).toEqual([]);
  });

  it("takes a return to the first city, the days adding up to the trip's", () => {
    expect(readRoute([stop("Lisboa", 4), stop("Porto", 4), stop("Lisboa", 6)], 14, current)).toEqual([
      stop("Lisboa", 4),
      stop("Porto", 4),
      stop("Lisboa", 6),
    ]);
  });

  it("refuses days that don't add up to the trip's, or a stop out of bounds", () => {
    expect(readRoute([stop("Lisboa", 4), stop("Porto", 4), stop("Lisboa", 5)], 14, current)).toEqual([]);
    expect(readRoute([stop("Lisboa", 0), stop("Porto", 14)], 14, current)).toEqual([]);
    expect(readRoute([stop("Lisboa", 3), stop("Porto", 11)], 14, current)).toEqual([]);
    expect(readRoute([stop("Lisboa", 2.6), stop("Porto", 11.4)], 14, current)).toEqual([]);
  });

  it("refuses one stop, more than a trip may have, or the same place twice running", () => {
    expect(readRoute([stop("Lisboa", 7)], 7, current)).toEqual([]);
    expect(readRoute(Array.from({ length: 9 }, (_, i) => stop(`City ${String.fromCharCode(65 + i)}`, 1)), 9, current)).toEqual([]);
    expect(readRoute([stop("Lisboa", 4), stop("lisboa", 4), stop("Porto", 6)], 14, current)).toEqual([]);
  });

  it("keeps every stop of a long route, the first city coming back at the end", () => {
    const told = [stop("Rome", 3), stop("Milan", 2), stop("Verona", 1), stop("Venice", 2), stop("Bologna", 4), stop("Florence", 1), stop("Rome", 1)];
    expect(readRoute(told, 14, current).map((s) => [s.name, s.days])).toEqual(told.map((s) => [s.name, s.days]));
  });

  it("offers nothing when it is the plan's own route", () => {
    expect(readRoute([stop("Lisboa", 7), stop("Porto", 7)], 14, current)).toEqual([]);
    expect(readRoute([stop("lisboa", 7), stop("PORTO", 7)], 14, current)).toEqual([]);
  });

  // "We go back to Lisboa a day earlier" read the same places in the same order as the plan's own route, and was
  // never offered.
  it("offers days moved from one of its places to another", () => {
    expect(readRoute([stop("lisboa", 5), stop("PORTO", 9)], 14, current)).toEqual([stop("lisboa", 5), stop("PORTO", 9)]);
    expect(readRoute([stop("Lisboa", 8), stop("Porto", 6)], 14, current)).toEqual([stop("Lisboa", 8), stop("Porto", 6)]);
  });

  it("refuses names the destination field wouldn't take, and anything not a list of stops", () => {
    expect(readRoute([stop("L", 7), stop("Porto", 7)], 14, current)).toEqual([]);
    expect(readRoute([stop("Lisboa <script>", 7), stop("Porto", 7)], 14, current)).toEqual([]);
    expect(readRoute("Lisboa, Porto", 14, current)).toEqual([]);
    expect(readRoute([null, stop("Porto", 14)], 14, current)).toEqual([]);
  });
});

describe("the last day of a trip along a route", () => {
  it("is as many days from the start as the route has", () => {
    expect(routeEndDate("2027-03-10", [stop("Lisboa", 7), stop("Évora", 7), stop("Porto", 7)])).toBe("2027-03-30");
    expect(routeEndDate("2026-12-28", [stop("Lisboa", 3), stop("Porto", 2)])).toBe("2027-01-01");
    expect(routeEndDate("2027-03-10", [])).toBeNull();
    expect(routeEndDate("not a date", [stop("Lisboa", 3), stop("Porto", 2)])).toBeNull();
  });
});

describe("a route's other forms", () => {
  const route = [stop("Lisboa", 4), stop("Porto", 4), stop("Lisboa", 6)];

  it("reads as its stops in order", () => {
    expect(routeLabel(route)).toBe("Lisboa → Porto → Lisboa");
  });

  it("becomes the wizard's multi-city rows, as the request reader fills them", () => {
    expect(routeRows(route)).toEqual([
      { city: "Lisboa", nights: 4 },
      { city: "Porto", nights: 4 },
      { city: "Lisboa", nights: 6 },
    ]);
  });

  it("is read from a plan's days, one stop per stay", () => {
    const days = [..."LLLPPLL"].map((c) => ({ city: c === "L" ? "Lisboa, Portugal" : "Porto" }));
    expect(planRoute(days)).toEqual([{ name: "Lisboa", days: 3 }, { name: "Porto", days: 2 }, { name: "Lisboa", days: 2 }]);
    // A day with no city counts in the stay before it.
    expect(planRoute([{ city: "Porto" }, {}, { city: "Lisboa" }])).toEqual([{ name: "Porto", days: 2 }, { name: "Lisboa", days: 1 }]);
    expect(planRoute([{}, {}])).toEqual([]);
  });
});

// "Put Pisa as a stop on day 2" on Florence and Bologna was read as Florence, then Pisa: Bologna was gone, and the
// traveller had never mentioned it.
describe("leftOutUnnamed: a city a new route drops that the traveller never named", () => {
  const now = [{ name: "Florence" }, { name: "Bologna" }];
  const toPisa = [{ name: "Florence" }, { name: "Pisa" }];

  it("finds the city the message says nothing about", () => {
    expect(leftOutUnnamed(now, toPisa, "Aggiungi una tappa a Pisa il giorno 2")).toEqual(["Bologna"]);
    expect(leftOutUnnamed(now, [{ name: "Peccioli" }, { name: "Bologna" }], "Il giorno 2 prima Peccioli, poi Pisa e alla fine Bologna")).toEqual(["Florence"]);
  });

  it("finds none when the message names what it drops, whatever the case or the accents", () => {
    expect(leftOutUnnamed(now, toPisa, "Il giorno 2 dormiamo a Pisa invece che a BOLOGNA")).toEqual([]);
    expect(leftOutUnnamed([{ name: "Málaga" }, { name: "Sevilla" }], [{ name: "Sevilla" }, { name: "Cádiz" }], "skip malaga, add Cadiz")).toEqual([]);
    expect(leftOutUnnamed([{ name: "San Sebastián" }, { name: "Bilbao" }], [{ name: "Bilbao" }, { name: "Vitoria" }], "no San Sebastian, Vitoria after Bilbao")).toEqual([]);
  });

  it("finds none when every city is still on the route, in any order or twice", () => {
    expect(leftOutUnnamed(now, [{ name: "bologna" }, { name: "Florence, Italia" }], "the other way round")).toEqual([]);
    expect(leftOutUnnamed([{ name: "Lisboa" }, { name: "Porto" }, { name: "Lisboa" }], [{ name: "Lisboa" }, { name: "Porto" }], "no going back")).toEqual([]);
  });

  it("reads a name only as whole words", () => {
    // "Bari" is not named by "Barista", nor "Nice" by "nicer".
    expect(leftOutUnnamed([{ name: "Bari" }, { name: "Lecce" }], [{ name: "Lecce" }, { name: "Matera" }], "a barista course in Matera")).toEqual(["Bari"]);
    expect(leftOutUnnamed([{ name: "Nice" }, { name: "Lyon" }], [{ name: "Lyon" }, { name: "Paris" }], "somewhere nicer: Paris")).toEqual(["Nice"]);
  });

  it("names a city left out twice once", () => {
    expect(leftOutUnnamed([{ name: "Lisboa" }, { name: "Porto" }, { name: "Lisboa" }], [{ name: "Porto" }, { name: "Faro" }], "Faro at the end")).toEqual(["Lisboa"]);
  });
});

describe("orderTold: the plan's cities in the order a message gives them", () => {
  // Innsbruck, then Vienna, then Salzburg.
  const now = [{ name: "Innsbruck", days: 2 }, { name: "Vienna", days: 2 }, { name: "Salzburg", days: 1 }];
  const viena = [{ name: "Innsbruck", days: 2 }, { name: "Viena", days: 3 }];

  it("reads the cities in the message's order when it orders them otherwise than the plan", () => {
    expect(orderTold("We land in Vienna on 16 December, Salzburg on the 18th and Innsbruck on the 20th", now)).toEqual(["Vienna", "Salzburg", "Innsbruck"]);
    expect(orderTold("Salzburg first, then Innsbruck", now)).toEqual(["Salzburg", "Innsbruck"]);
    expect(orderTold("Can we reverse the order: Salzburg, Vienna, Innsbruck", now)).toEqual(["Salzburg", "Vienna", "Innsbruck"]);
  });

  it("reads the order in Spanish, Italian and Portuguese, by its words or its dates", () => {
    expect(orderTold("Primero Viena y luego Innsbruck", viena)).toEqual(["Viena", "Innsbruck"]);
    expect(orderTold("Prima Vienna, poi Innsbruck", now)).toEqual(["Vienna", "Innsbruck"]);
    expect(orderTold("Chegamos em Viena e depois vamos para Innsbruck", viena)).toEqual(["Viena", "Innsbruck"]);
    expect(orderTold("Vienna il 16 dicembre, Innsbruck il 19", now)).toEqual(["Vienna", "Innsbruck"]);
    expect(orderTold("Salzburg on day 1, Vienna on day 3", now)).toEqual(["Salzburg", "Vienna"]);
    expect(orderTold("Salzburg on the 16th, Vienna on the 18th", now)).toEqual(["Salzburg", "Vienna"]);
  });

  it("reads none when the message keeps the plan's order", () => {
    expect(orderTold("Innsbruck first, then Vienna", now)).toEqual([]);
    expect(orderTold("After Vienna we go on to Salzburg", now)).toEqual([]);
  });

  it("reads none for a message that compares them, names one, or doesn't order them", () => {
    expect(orderTold("Salzburg or Vienna for the first evening?", now)).toEqual([]);
    expect(orderTold("Which is nicer, Salzburg and Innsbruck?", now)).toEqual([]);
    expect(orderTold("We may like Salzburg more than Innsbruck", now)).toEqual([]);
    expect(orderTold("Then add the opera in Vienna", now)).toEqual([]);
    expect(orderTold("A day trip from Salzburg to Vienna after lunch?", now)).toEqual([]);
  });

  it("matches whole names whatever the case or the accents, each city once", () => {
    const back = [{ name: "Lisboa", days: 3 }, { name: "Porto", days: 2 }, { name: "Lisboa", days: 2 }];
    expect(orderTold("porto first, then LISBOA", back)).toEqual(["Porto", "Lisboa"]);
    expect(orderTold("Start in Zürich, then Bern", [{ name: "Bern" }, { name: "Zurich" }])).toEqual(["Zurich", "Bern"]);
    // "Bath" is not named by "Bathurst".
    expect(orderTold("Bathurst first, then London", [{ name: "London" }, { name: "Bath" }])).toEqual([]);
  });
});

describe("namedIn", () => {
  it("counts the places the message names, whole and each once", () => {
    const route = [{ name: "São Paulo" }, { name: "Rio" }, { name: "São Paulo" }, { name: "Paraty" }];
    expect(namedIn(route, "from Sao Paulo to RIO and back to são paulo")).toBe(2);
    expect(namedIn(route, "the riot of colours")).toBe(0);
  });
});

describe("daysAlong", () => {
  it("gives each stop its days, dated from the start", () => {
    const days = daysAlong([{ name: "Lisboa", days: 2 }, { name: "Porto", days: 1 }], "2027-02-27");
    expect(days.map((d) => [d.day_number, d.date, d.city])).toEqual([[1, "2027-02-27", "Lisboa"], [2, "2027-02-28", "Lisboa"], [3, "2027-03-01", "Porto"]]);
    expect(daysAlong([{ name: "Lisboa", days: 1 }]).map((d) => d.date)).toEqual([""]);
  });
});

describe("mayTellRoute", () => {
  it("is so for travelling on, an order, or a place's days, in the four languages", () => {
    for (const message of [
      "Travelling by car to Agra and Jaipur",
      "Delhi, then Agra",
      "2 nights in Florence too",
      "dormire 2 notti a Napoli",
      "en coche hasta Granada",
      "3 dias em Paraty",
      "in treno a Firenze",
    ]) {
      expect(mayTellRoute(message), message).toBe(true);
    }
  });

  it("is not for a change to a stop, a meal or a price", () => {
    for (const message of ["something cheaper for lunch", "more museums please", "un ristorante vegetariano", "why is it so expensive?"]) {
      expect(mayTellRoute(message), message).toBe(false);
    }
  });
});
