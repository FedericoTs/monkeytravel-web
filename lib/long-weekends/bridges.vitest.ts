import { describe, expect, it } from "vitest";
import { addIsoDaysOrThrow } from "@/lib/dates/iso-date";
import {
  bridgeGroups,
  bridgesIn,
  holidaysFor,
  planLeave,
  readyMade,
  MAX_BRIDGE_DAYS,
  MAX_BRIDGE_LEAVE,
  MIN_BRIDGE_DAYS,
  type Bridge,
  type Holiday,
} from "./bridges";
import { CALENDARS_2027 } from "./calendars-2027";

/**
 * The runs of days off around a year's holidays, on the holidays the 2027 calendar post lists (Italy, England and
 * Scotland, Spain's December), and the best use of a few days of leave, checked against trying every combination.
 */

const h = (date: string, name: string, scope: Holiday["scope"] = "national", extra: Partial<Holiday> = {}): Holiday => ({
  date,
  name,
  scope,
  ...extra,
});

const ITALY: Holiday[] = [
  h("2027-01-01", "Capodanno"),
  h("2027-01-06", "Epifania"),
  h("2027-03-29", "Lunedì dell'Angelo"),
  h("2027-04-25", "Festa della Liberazione"),
  h("2027-05-01", "Festa del Lavoro"),
  h("2027-06-02", "Festa della Repubblica"),
  h("2027-08-15", "Ferragosto"),
  h("2027-10-04", "San Francesco d'Assisi"),
  h("2027-11-01", "Ognissanti"),
  h("2027-12-08", "Immacolata Concezione"),
  h("2027-12-25", "Natale"),
  h("2027-12-26", "Santo Stefano"),
];

const UK: Holiday[] = [
  h("2027-01-01", "New Year's Day"),
  h("2027-01-04", "2nd January (substitute day)", ["SCT"], { substituteFor: "2027-01-02" }),
  h("2027-03-17", "St Patrick's Day", ["NIR"]),
  h("2027-03-26", "Good Friday"),
  h("2027-03-29", "Easter Monday", ["ENG", "NIR"]),
  h("2027-05-03", "Early May bank holiday"),
  h("2027-05-31", "Spring bank holiday"),
  h("2027-07-12", "Battle of the Boyne", ["NIR"]),
  h("2027-08-02", "Summer bank holiday", ["SCT"]),
  h("2027-08-30", "Summer bank holiday", ["ENG", "NIR"]),
  h("2027-11-30", "St Andrew's Day", ["SCT"]),
  h("2027-12-27", "Christmas Day (substitute day)", "national", { substituteFor: "2027-12-25" }),
  h("2027-12-28", "Boxing Day (substitute day)", "national", { substituteFor: "2027-12-26" }),
  h("2028-01-03", "New Year's Day (substitute day)", "national", { substituteFor: "2028-01-01" }),
];

const SPAIN: Holiday[] = [
  h("2027-03-19", "San José", ["GA", "MD"]),
  h("2027-12-06", "Día de la Constitución"),
  h("2027-12-08", "Inmaculada Concepción"),
  h("2027-12-25", "Natividad del Señor"),
];

const run = (bridges: Bridge[], start: string, end: string) => bridges.find((b) => b.start === start && b.end === end);
const holds = (b: Bridge, day: string) => b.start <= day && day <= b.end;

/** An invented run of days off, for the steps that take runs as given. */
const made = (start: string, end: string, leave: string[]): Bridge => ({
  start,
  end,
  daysOff: (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1,
  leave,
  holidays: [h("2027-07-07", "Invented holiday")],
});
// Wednesday 7 July with two days of leave either side: Saturday to Wednesday, or Wednesday to Sunday.
const UP_TO_WEDNESDAY = made("2027-07-03", "2027-07-07", ["2027-07-05", "2027-07-06"]);
const FROM_WEDNESDAY = made("2027-07-07", "2027-07-11", ["2027-07-08", "2027-07-09"]);

describe("bridgesIn", () => {
  const italy = bridgesIn(2027, ITALY);

  it("finds the ponti the calendar names", () => {
    const epiphany = run(italy, "2027-01-01", "2027-01-06");
    expect(epiphany).toMatchObject({ daysOff: 6, leave: ["2027-01-04", "2027-01-05"] });
    expect(epiphany!.holidays.map((x) => x.name)).toEqual(["Capodanno", "Epifania"]);
    // 2 June and 8 December are Wednesdays: five days off for two days of leave.
    for (const day of ["2027-06-02", "2027-12-08"]) {
      expect(italy.some((b) => holds(b, day) && b.daysOff === 5 && b.leave.length === 2)).toBe(true);
    }
  });

  it("gives the Friday and Monday holidays as long weekends that take no leave", () => {
    expect(readyMade(italy).map((b) => [b.start, b.end])).toEqual([
      ["2027-01-01", "2027-01-03"],
      ["2027-03-27", "2027-03-29"],
      ["2027-10-02", "2027-10-04"],
      ["2027-10-30", "2027-11-01"],
    ]);
  });

  it("joins substitute days across the new year", () => {
    const england = bridgesIn(2027, holidaysFor(UK, "ENG"));
    expect(run(england, "2027-12-25", "2028-01-03")).toMatchObject({
      daysOff: 10,
      leave: ["2027-12-29", "2027-12-30", "2027-12-31"],
    });
    expect(run(england, "2027-12-25", "2028-01-03")!.holidays.map((x) => x.date)).toEqual([
      "2027-12-27",
      "2027-12-28",
      "2028-01-03",
    ]);
  });

  it("reads each region's own days: Easter takes more leave in Scotland, which has no Easter Monday", () => {
    const easter = (b: Bridge) => holds(b, "2027-03-26") && holds(b, "2027-03-29") && b.daysOff === 10;
    expect(bridgesIn(2027, holidaysFor(UK, "ENG")).some((b) => easter(b) && b.leave.length === 4)).toBe(true);
    const scotland = bridgesIn(2027, holidaysFor(UK, "SCT"));
    expect(scotland.some((b) => easter(b) && b.leave.length === 4)).toBe(false);
    expect(scotland.some((b) => easter(b) && b.leave.length === 5)).toBe(true);
    expect(scotland.some((b) => holds(b, "2027-11-30"))).toBe(true);
  });

  it("finds Spain's December bridge for one day of leave and for three", () => {
    const spain = bridgesIn(2027, holidaysFor(SPAIN, null));
    expect(run(spain, "2027-12-04", "2027-12-08")?.leave).toEqual(["2027-12-07"]);
    expect(run(spain, "2027-12-04", "2027-12-12")?.leave).toEqual(["2027-12-07", "2027-12-09", "2027-12-10"]);
  });

  it("keeps a longer run only when it takes more leave for more days", () => {
    for (const b of italy) {
      const around = italy.filter((o) => o !== b && o.holidays.some((x) => b.holidays.includes(x)));
      expect(around.some((o) => o.leave.length <= b.leave.length && o.daysOff >= b.daysOff && o.leave.length < b.leave.length)).toBe(false);
    }
  });

  it("gives runs of days off that can't grow without more leave, within the limits", () => {
    for (const holidays of [ITALY, holidaysFor(UK, "ENG"), holidaysFor(UK, "SCT"), holidaysFor(UK, "NIR"), holidaysFor(SPAIN, "MD")]) {
      const dates = new Set(holidays.map((x) => x.date));
      const weekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
      const off = (d: string) => weekend(d) || dates.has(d);
      const bridges = bridgesIn(2027, holidays);
      expect(bridges.length).toBeGreaterThan(0);
      for (const b of bridges) {
        const days = Array.from({ length: b.daysOff }, (_, i) => addIsoDaysOrThrow(b.start, i));
        expect(days.at(-1)).toBe(b.end);
        expect(off(addIsoDaysOrThrow(b.start, -1))).toBe(false);
        expect(off(addIsoDaysOrThrow(b.end, 1))).toBe(false);
        expect(b.leave).toEqual(days.filter((d) => !off(d)));
        expect(b.holidays.length).toBeGreaterThan(0);
        expect(b.holidays.every((x) => holds(b, x.date) && !weekend(x.date))).toBe(true);
        expect(b.daysOff).toBeGreaterThanOrEqual(MIN_BRIDGE_DAYS);
        expect(b.daysOff).toBeLessThanOrEqual(MAX_BRIDGE_DAYS);
        expect(b.leave.length).toBeLessThanOrEqual(MAX_BRIDGE_LEAVE);
        expect(b.start.startsWith("2027-")).toBe(true);
      }
    }
  });

  it("gives no run for days off in a row that outlast the longest trip, not a cut-down one", () => {
    // Every weekday from Monday 5 to Friday 16 July: off from Saturday 3 to Sunday 18, sixteen days in a row.
    const fortnight = Array.from({ length: 12 }, (_, i) => addIsoDaysOrThrow("2027-07-05", i))
      .filter((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))
      .map((d) => h(d, "Invented holiday"));
    expect(fortnight).toHaveLength(10);
    expect(MAX_BRIDGE_DAYS).toBeLessThan(16);
    expect(bridgesIn(2027, fortnight)).toEqual([]);
  });

  it("drops a run that takes more leave for no more days off, at the longest trip too", () => {
    // Invented July holidays around which four days of leave and five both reach the longest trip.
    const july = ["2027-07-12", "2027-07-20", "2027-07-21", "2027-07-26", "2027-07-27", "2027-07-28", "2027-07-30"];
    const bridges = bridgesIn(2027, july.map((d) => h(d, "Invented holiday")));
    expect(run(bridges, "2027-07-20", "2027-08-02")).toMatchObject({
      daysOff: MAX_BRIDGE_DAYS,
      leave: ["2027-07-22", "2027-07-23", "2027-07-29", "2027-08-02"],
    });
    // The same fourteen days off from Thursday 15 July would take five days of leave.
    expect(run(bridges, "2027-07-15", "2027-07-28")).toBeUndefined();
  });
});

describe("holidaysFor", () => {
  it("gives a region the country's days and its own, never another region's", () => {
    expect(holidaysFor(SPAIN, "MD").map((x) => x.date)).toContain("2027-03-19");
    expect(holidaysFor(SPAIN, "CT").map((x) => x.date)).not.toContain("2027-03-19");
    expect(holidaysFor(SPAIN, null).map((x) => x.date)).toEqual(["2027-12-06", "2027-12-08", "2027-12-25"]);
  });

  it("never counts a day only some get off", () => {
    const brazil = [
      h("2027-02-08", "Carnaval", "national", { optional: true }),
      h("2027-02-09", "Carnaval", "national", { optional: true }),
      h("2027-04-21", "Tiradentes"),
    ];
    expect(holidaysFor(brazil, null).map((x) => x.date)).toEqual(["2027-04-21"]);
    expect(bridgesIn(2027, holidaysFor(brazil, null)).every((b) => b.start > "2027-02-10")).toBe(true);
  });

  it("counts those days when the reader says they get them", () => {
    const brazil = [
      h("2027-02-08", "Carnaval", "national", { optional: true }),
      h("2027-02-09", "Carnaval", "national", { optional: true }),
      h("2027-04-21", "Tiradentes"),
    ];
    const withCarnival = holidaysFor(brazil, null, true);
    expect(withCarnival.map((x) => x.date)).toEqual(["2027-02-08", "2027-02-09", "2027-04-21"]);
    expect(run(bridgesIn(2027, withCarnival), "2027-02-06", "2027-02-09")).toMatchObject({ daysOff: 4, leave: [] });
  });
});

describe("bridgeGroups", () => {
  const span = (b: Bridge) => `${b.start}..${b.end}`;

  it("gathers New Year and Epiphany into one stretch, with what each day of leave buys", () => {
    const [january] = bridgeGroups(bridgesIn(2027, ITALY));
    expect(january.holidays.map((x) => x.name)).toEqual(["Capodanno", "Epifania"]);
    expect(january.options.map((b) => [b.leave.length, b.daysOff, span(b)])).toEqual([
      [0, 3, "2027-01-01..2027-01-03"],
      [1, 4, "2027-01-01..2027-01-04"],
      [2, 6, "2027-01-01..2027-01-06"],
      [3, 7, "2027-01-01..2027-01-07"],
      [4, 10, "2027-01-01..2027-01-10"],
      [5, 11, "2027-01-01..2027-01-11"],
    ]);
  });

  it("gives one stretch per holiday when they are far apart, in date order", () => {
    const groups = bridgeGroups(bridgesIn(2027, ITALY));
    expect(groups.map((g) => g.holidays.map((x) => x.date).join(" "))).toEqual([
      "2027-01-01 2027-01-06",
      "2027-03-29",
      "2027-06-02",
      "2027-10-04",
      "2027-11-01",
      "2027-12-08",
    ]);
  });

  it("takes each stretch's longest run for its leave, from whichever holiday it starts", () => {
    const june = bridgeGroups(bridgesIn(2027, ITALY)).find((g) => g.holidays[0].date === "2027-06-02")!;
    expect(june.options.map((b) => [b.leave.length, span(b)])).toEqual([
      [2, "2027-06-02..2027-06-06"],
      [3, "2027-06-02..2027-06-07"],
      [4, "2027-05-29..2027-06-06"],
      [5, "2027-05-29..2027-06-07"],
    ]);
    // Scotland has no Easter Monday: the week before Good Friday buys more than the days after it.
    const easter = bridgeGroups(bridgesIn(2027, holidaysFor(UK, "SCT"))).find((g) => g.holidays[0].name === "Good Friday")!;
    expect(easter.options.map((b) => [b.leave.length, b.daysOff])).toEqual([
      [0, 3],
      [1, 4],
      [2, 5],
      [3, 6],
      [4, 9],
      [5, 10],
    ]);
    expect(span(easter.options[4])).toBe("2027-03-20..2027-03-28");
  });

  it("joins Spain's two December holidays into one puente", () => {
    const groups = bridgeGroups(bridgesIn(2027, holidaysFor(SPAIN, null)));
    const december = groups.find((g) => g.holidays.some((x) => x.date === "2027-12-06"))!;
    expect(december.holidays.map((x) => x.date)).toEqual(["2027-12-06", "2027-12-08"]);
    // The Monday holiday makes a long weekend; one day of leave, Tuesday, joins it to Wednesday's.
    expect(december.options.slice(0, 2).map((b) => [b.leave, span(b)])).toEqual([
      [[], "2027-12-04..2027-12-06"],
      [["2027-12-07"], "2027-12-04..2027-12-08"],
    ]);
  });

  it("never offers more leave for no more days, and keeps every run inside its stretch", () => {
    for (const holidays of [ITALY, holidaysFor(UK, "ENG"), holidaysFor(UK, "SCT"), holidaysFor(SPAIN, "MD")]) {
      const bridges = bridgesIn(2027, holidays);
      const groups = bridgeGroups(bridges);
      for (const g of groups) {
        expect(g.options.length).toBeGreaterThan(0);
        for (let i = 1; i < g.options.length; i++) {
          expect(g.options[i].leave.length).toBeGreaterThan(g.options[i - 1].leave.length);
          expect(g.options[i].daysOff).toBeGreaterThan(g.options[i - 1].daysOff);
        }
        for (const o of g.options) expect(bridges).toContain(o);
      }
      for (let i = 1; i < groups.length; i++) {
        const lastEnd = groups[i - 1].options.map((b) => b.end).sort().at(-1)!;
        expect(groups[i].options.every((b) => b.start > lastEnd)).toBe(true);
      }
    }
  });

  it("puts runs that share a day in one stretch, and on a tie offers the earlier", () => {
    const groups = bridgeGroups([FROM_WEDNESDAY, UP_TO_WEDNESDAY]);
    expect(groups).toHaveLength(1);
    expect(groups[0].options).toEqual([UP_TO_WEDNESDAY]);
  });

  it("drops a run that takes more leave for the same days off", () => {
    const oneDay = made("2027-07-03", "2027-07-07", ["2027-07-05"]);
    expect(bridgeGroups([oneDay, FROM_WEDNESDAY])[0].options).toEqual([oneDay]);
  });
});

describe("planLeave", () => {
  /** Every set of runs that don't overlap and fit the leave: the most days off any of them gives. */
  function mostDaysOff(bridges: Bridge[], budget: number): number {
    const runs = bridges.filter((b) => b.leave.length > 0).sort((a, b) => a.start.localeCompare(b.start));
    let most = 0;
    const walk = (from: number, used: number, days: number, lastEnd: string) => {
      most = Math.max(most, days);
      for (let i = from; i < runs.length; i++) {
        const r = runs[i];
        if (r.start <= lastEnd || used + r.leave.length > budget) continue;
        walk(i + 1, used + r.leave.length, days + r.daysOff, r.end);
      }
    };
    walk(0, 0, 0, "");
    return most;
  }

  it("finds the most days off for each amount of leave, as trying every combination does", () => {
    for (const holidays of [ITALY, holidaysFor(UK, "ENG"), holidaysFor(UK, "SCT")]) {
      const bridges = bridgesIn(2027, holidays);
      let before = planLeave(bridges, 0);
      expect(before).toEqual({ bridges: [], daysOff: 0, leave: 0 });
      for (let budget = 1; budget <= 5; budget++) {
        const plan = planLeave(bridges, budget);
        expect(plan.daysOff).toBe(mostDaysOff(bridges, budget));
        expect(plan.leave).toBeLessThanOrEqual(budget);
        expect(plan.leave).toBe(plan.bridges.reduce((n, b) => n + b.leave.length, 0));
        expect(plan.daysOff).toBe(plan.bridges.reduce((n, b) => n + b.daysOff, 0));
        for (let i = 1; i < plan.bridges.length; i++) expect(plan.bridges[i].start > plan.bridges[i - 1].end).toBe(true);
        // On a tie with less leave, the plan that takes less.
        if (plan.daysOff === before.daysOff) expect(plan.leave).toBe(before.leave);
        before = plan;
      }
    }
  });

  it("gives Milan a ponte of five days for one day of leave, where the national days alone need two", () => {
    const december = (city: string | null) =>
      bridgesIn(2027, holidaysFor(CALENDARS_2027.IT.holidays, city)).filter((b) => b.start.startsWith("2027-12-0"));
    expect(december("MI").filter((b) => b.leave.length === 1)).toEqual([
      expect.objectContaining({ start: "2027-12-04", end: "2027-12-08", daysOff: 5, leave: ["2027-12-06"] }),
    ]);
    expect(december(null).some((b) => b.leave.length === 1 && b.daysOff >= 5)).toBe(false);
    // A fifth run for one day of leave: five of those now beat New Year's six days for two.
    const plan = planLeave(bridgesIn(2027, holidaysFor(CALENDARS_2027.IT.holidays, "MI")), 5);
    expect(plan.daysOff).toBe(21);
    expect(plan.bridges.map((b) => `${b.start} ${b.end}`)).toEqual([
      "2027-01-01 2027-01-04",
      "2027-03-27 2027-03-30",
      "2027-10-02 2027-10-05",
      "2027-10-30 2027-11-02",
      "2027-12-04 2027-12-08",
    ]);
  });

  it("plans India's leave around the compulsory days, and Delhi's and Uttarakhand's around their own three too", () => {
    const india = (region: string | null) => bridgesIn(2027, holidaysFor(CALENDARS_2027.IN.holidays, region));
    // No day stands in for a holiday on a weekend: Independence Day, a Sunday, makes no run.
    expect(india(null).some((b) => b.start <= "2027-08-15" && "2027-08-15" <= b.end)).toBe(false);
    // Five days of leave: five four-day weekends, Republic Day's, Easter's, Mahavir Jayanti's and May's two.
    const plan = planLeave(india(null), 5);
    expect(plan.daysOff).toBe(20);
    expect(plan.bridges.map((b) => `${b.start} ${b.end}`)).toEqual([
      "2027-01-23 2027-01-26",
      "2027-03-26 2027-03-29",
      "2027-04-17 2027-04-20",
      "2027-05-15 2027-05-18",
      "2027-05-20 2027-05-23",
    ]);
    // Ram Navami, the Thursday before Mahavir Jayanti's Monday, makes five days off for one day of leave.
    for (const region of ["DL", "UT"]) {
      expect(planLeave(india(region), 1).bridges, region).toEqual([
        expect.objectContaining({ start: "2027-04-15", end: "2027-04-19", daysOff: 5, leave: ["2027-04-16"] }),
      ]);
      expect(planLeave(india(region), 5).daysOff, region).toBe(21);
    }
  });

  it("finds the long weekends the 2027 calendar post names for Canada, Australia, Singapore and Malaysia", () => {
    const runs = (code: "CA" | "AU" | "SG" | "MY", place: string | null) =>
      bridgesIn(2027, holidaysFor(CALENDARS_2027[code].holidays, place));
    const free = (bridges: Bridge[]) => readyMade(bridges).map((b) => `${b.start} ${b.end}`);
    const run = (start: string, end: string, daysOff: number, leave: string[]) =>
      expect.objectContaining({ start, end, daysOff, leave });

    // Canada: the Monday and Friday holidays make three-day weekends; one Friday turns a Thursday holiday into four.
    expect(free(runs("CA", "ON"))).toEqual([
      "2027-01-01 2027-01-03",
      "2027-02-13 2027-02-15",
      "2027-03-26 2027-03-28",
      "2027-05-22 2027-05-24",
      "2027-09-04 2027-09-06",
      "2027-10-09 2027-10-11",
    ]);
    expect(runs("CA", "ON")).toContainEqual(run("2027-07-01", "2027-07-04", 4, ["2027-07-02"]));
    expect(runs("CA", "BC")).toContainEqual(run("2027-09-30", "2027-10-03", 4, ["2027-10-01"]));
    expect(runs("CA", "BC")).toContainEqual(run("2027-11-11", "2027-11-14", 4, ["2027-11-12"]));
    // Quebec: St-Jean-Baptiste Day and Canada Day, a week apart, joined by five days of leave.
    expect(runs("CA", "QC")).toContainEqual(
      run("2027-06-24", "2027-07-04", 11, ["2027-06-25", "2027-06-28", "2027-06-29", "2027-06-30", "2027-07-02"]),
    );

    // Australia, in every state and territory: Easter, Australia Day and Christmas into the new year.
    for (const state of ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"]) {
      const au = runs("AU", state);
      expect(free(au), state).toEqual(expect.arrayContaining(["2027-03-26 2027-03-29", "2027-12-25 2027-12-28"]));
      expect(au, state).toContainEqual(run("2027-03-26", "2027-03-30", 5, ["2027-03-30"]));
      expect(au, state).toContainEqual(
        run("2027-03-26", "2027-04-04", 10, ["2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02"]),
      );
      expect(au, state).toContainEqual(run("2027-01-23", "2027-01-26", 4, ["2027-01-25"]));
      expect(au, state).toContainEqual(run("2027-12-25", "2028-01-03", 10, ["2027-12-29", "2027-12-30", "2027-12-31"]));
    }

    // Singapore: five three-day weekends for no leave, then Hari Raya Haji to Vesak Day, Hari Raya Puasa, Deepavali.
    const sg = runs("SG", null);
    expect(free(sg)).toEqual([
      "2027-01-01 2027-01-03",
      "2027-02-06 2027-02-08",
      "2027-03-26 2027-03-28",
      "2027-05-15 2027-05-17",
      "2027-08-07 2027-08-09",
    ]);
    expect(sg).toContainEqual(run("2027-05-15", "2027-05-23", 9, ["2027-05-18", "2027-05-19", "2027-05-21"]));
    expect(sg).toContainEqual(run("2027-03-10", "2027-03-14", 5, ["2027-03-11", "2027-03-12"]));
    expect(sg).toContainEqual(run("2027-10-28", "2027-10-31", 4, ["2027-10-29"]));

    // Kuala Lumpur: four days in June for no leave, beside six three-day weekends; Sarawak's Gawai Dayak.
    const kl = runs("MY", "KUL");
    expect(free(kl)).toEqual([
      "2027-01-01 2027-01-03",
      "2027-01-22 2027-01-24",
      "2027-01-30 2027-02-01",
      "2027-02-06 2027-02-08",
      "2027-05-15 2027-05-17",
      "2027-06-05 2027-06-08",
      "2027-08-14 2027-08-16",
    ]);
    expect(kl).toContainEqual(run("2027-03-10", "2027-03-14", 5, ["2027-03-12"]));
    expect(kl).toContainEqual(run("2027-05-15", "2027-05-23", 9, ["2027-05-18", "2027-05-19", "2027-05-21"]));
    expect(kl).toContainEqual(run("2027-08-28", "2027-08-31", 4, ["2027-08-30"]));
    expect(kl).toContainEqual(run("2027-09-16", "2027-09-19", 4, ["2027-09-17"]));
    expect(kl).toContainEqual(run("2027-10-28", "2027-10-31", 4, ["2027-10-29"]));
    expect(runs("MY", "SWK")).toContainEqual(run("2027-05-29", "2027-06-02", 5, ["2027-05-31"]));
  });

  it("plans Italy's five days of leave as the calendar would", () => {
    const plan = planLeave(bridgesIn(2027, ITALY), 5);
    expect(plan.daysOff).toBe(18);
    expect(plan.bridges.map((b) => b.start)).toEqual(["2027-01-01", "2027-03-27", "2027-10-02", "2027-10-30"]);
  });

  it("gives Gondomar four days in October for no leave, its own day beside the Republic's, and Funchal Madeira's days", () => {
    const portugal = (place: string | null) => bridgesIn(2027, holidaysFor(CALENDARS_2027.PT.holidays, place));
    const runs = (bridges: Bridge[]) => readyMade(bridges).map((b) => `${b.start} ${b.end}`);
    expect(runs(portugal("GDM"))).toContain("2027-10-02 2027-10-05");
    expect(runs(portugal(null))).not.toContain("2027-10-02 2027-10-05");
    // A week of leave: one more day off in Gondomar, the October run now five days for one.
    expect(planLeave(portugal(null), 5).daysOff).toBe(20);
    const gondomar = planLeave(portugal("GDM"), 5);
    expect(gondomar.daysOff).toBe(21);
    expect(gondomar.bridges.map((b) => `${b.start} ${b.end}`)).toContain("2027-10-02 2027-10-06");
    // Madeira's Dia da Autonomia is a long weekend of its own, and its July day takes seven days of leave further.
    expect(runs(portugal("FNC"))).toContain("2027-04-02 2027-04-04");
    expect(planLeave(portugal(null), 7).daysOff).toBe(25);
    expect(planLeave(portugal("FNC"), 7).daysOff).toBe(28);
  });

  it("gives Madrid the Almudena's bridge on top of its Comunidad's days, and Navarra a December long weekend", () => {
    const spain = (place: string | null) => bridgesIn(2027, holidaysFor(CALENDARS_2027.ES.holidays, place));
    const runs = (bridges: Bridge[]) => readyMade(bridges).map((b) => `${b.start} ${b.end}`);
    // San Francisco Javier on Friday 3 December and the Constitution's Monday: four days off in Navarra for no leave.
    expect(runs(spain("NC"))).toContain("2027-12-03 2027-12-06");
    expect(runs(spain(null))).not.toContain("2027-12-03 2027-12-06");
    // The Almudena on Tuesday 9 November: the Monday's leave makes four days off, in the city and not its Comunidad.
    expect(run(spain("MAD"), "2027-11-06", "2027-11-09")?.leave).toEqual(["2027-11-08"]);
    expect(run(spain("MD"), "2027-11-06", "2027-11-09")).toBeUndefined();
    // Eight days of leave reach it: two more days off in the city than in its Comunidad.
    expect(planLeave(spain("MD"), 8).daysOff).toBe(32);
    const madrid = planLeave(spain("MAD"), 8);
    expect(madrid.daysOff).toBe(34);
    expect(madrid.bridges.map((b) => `${b.start} ${b.end}`)).toContain("2027-11-06 2027-11-09");
    expect(planLeave(spain("NC"), 5).daysOff).toBe(24);
  });

  it("takes no runs with no leave, a negative amount or a fraction rounded down", () => {
    const bridges = bridgesIn(2027, ITALY);
    expect(planLeave(bridges, -3).bridges).toEqual([]);
    expect(planLeave(bridges, 1.9)).toEqual(planLeave(bridges, 1));
    expect(planLeave(bridges, 40).bridges.every((b) => b.leave.length > 0)).toBe(true);
  });

  it("never takes two runs that share a day: that day would count twice", () => {
    const plan = planLeave([UP_TO_WEDNESDAY, FROM_WEDNESDAY], 4);
    expect(plan.bridges).toHaveLength(1);
    expect(plan).toMatchObject({ daysOff: 5, leave: 2 });
  });

  it("takes the run with less leave when two give the same days off", () => {
    const oneDay = made("2027-07-03", "2027-07-07", ["2027-07-05"]);
    expect(planLeave([oneDay, FROM_WEDNESDAY], 2)).toEqual({ bridges: [oneDay], daysOff: 5, leave: 1 });
  });
});
