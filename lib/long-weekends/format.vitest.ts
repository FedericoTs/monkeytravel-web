import { describe, expect, it } from "vitest";
import { COPY } from "./copy";
import { formatDate, formatDay, formatDays, formatLongDay, formatRange } from "./format";

/** Dates written as each page's readers write them, from fixed names, so the server and the browser agree. */

const it_ = COPY["ponti-2027"];
const us = COPY["long-weekends-2027"];
const uk = COPY["bank-holidays-2027"];
const es = COPY["puentes-2027"];
const br = COPY["feriados-prolongados-2027"];
const pt = COPY["pontes-2027"];

describe("formatDay and formatLongDay", () => {
  it("write the weekday with the day, in each page's order", () => {
    expect(formatDay("2027-06-02", it_.dates)).toBe("mercoledì 2 giu");
    expect(formatDay("2027-06-02", us.dates)).toBe("Wed Jun 2");
    expect(formatDay("2027-06-02", uk.dates)).toBe("Wed 2 Jun");
    expect(formatLongDay("2027-06-02", it_.dates)).toBe("mercoledì 2 giugno");
    expect(formatLongDay("2027-06-02", es.dates)).toBe("miércoles 2 de junio");
    expect(formatLongDay("2027-06-02", br.dates)).toBe("quarta-feira, 2 de junho");
    expect(formatLongDay("2027-06-02", us.dates)).toBe("Wednesday, June 2");
    expect(formatLongDay("2027-06-02", uk.dates)).toBe("Wednesday 2 June");
  });

  it("spell out the weekday where its short name is also a month's", () => {
    // Italian and Spanish "mar" is Tuesday and March: "mar 30 mar" can't be read.
    expect(formatDay("2027-03-30", it_.dates)).toBe("martedì 30 mar");
    expect(formatDay("2027-03-30", es.dates)).toBe("martes 30 mar");
    expect(formatDay("2027-03-30", br.dates)).toBe("ter 30 mar");
    expect(formatDay("2027-03-30", us.dates)).toBe("Tue Mar 30");
  });
});

describe("formatDate", () => {
  it("writes a date with its year and no weekday, as each page's readers do", () => {
    expect(formatDate("2026-12-07", it_.dates)).toBe("7 dicembre 2026");
    expect(formatDate("2026-12-07", es.dates)).toBe("7 de diciembre de 2026");
    expect(formatDate("2026-12-07", pt.dates)).toBe("7 de dezembro de 2026");
    expect(formatDate("2026-12-07", br.dates)).toBe("7 de dezembro de 2026");
    expect(formatDate("2026-12-07", us.dates)).toBe("December 7, 2026");
    expect(formatDate("2026-12-07", uk.dates)).toBe("7 December 2026");
  });
});

describe("list", () => {
  it("joins in each language's own way", () => {
    expect(it_.list(["Capodanno", "Pasquetta"])).toBe("Capodanno e Pasquetta");
    expect(us.list(["Tue Mar 30", "Fri Apr 2", "Mon Apr 5"])).toBe("Tue Mar 30, Fri Apr 2, and Mon Apr 5");
    expect(uk.list(["a", "b", "c"])).toBe("a, b and c");
    expect(br.list(["Natal", "Ano-Novo"])).toBe("Natal e Ano-Novo");
    expect(it_.list(["Natale"])).toBe("Natale");
    expect(it_.list([])).toBe("");
  });

  it("writes Italian's \"ed\" before a word that starts with e", () => {
    expect(it_.list(["Capodanno", "Epifania"])).toBe("Capodanno ed Epifania");
    expect(it_.list(["Natale", "Santo Stefano", "Epifania"])).toBe("Natale, Santo Stefano ed Epifania");
    expect(it_.list(["4–5 gen", "7–8 gen"])).toBe("4–5 gen e 7–8 gen");
  });

  it("writes Spanish's \"e\" before an i sound, and \"y\" before hie", () => {
    expect(es.list(["Día de la Constitución Española", "Inmaculada Concepción"])).toBe("Día de la Constitución Española e Inmaculada Concepción");
    expect(es.list(["Año Nuevo", "Epifanía del Señor"])).toBe("Año Nuevo y Epifanía del Señor");
    expect(es.list(["nieve", "hielo"])).toBe("nieve y hielo");
    expect(es.list(["agua", "hilo"])).toBe("agua e hilo");
    expect(es.list(["martes 7 dic", "9–10 dic"])).toBe("martes 7 dic y 9–10 dic");
  });
});

describe("formatRange", () => {
  it("names the month once when the run stays in it", () => {
    expect(formatRange("2027-06-02", "2027-06-06", it_.dates)).toBe("2–6 giu");
    expect(formatRange("2027-06-02", "2027-06-06", us.dates)).toBe("Jun 2–6");
  });

  it("names both months when the run crosses one, and the year only when it ends in the next", () => {
    expect(formatRange("2027-05-29", "2027-06-06", it_.dates)).toBe("29 mag – 6 giu");
    expect(formatRange("2027-05-29", "2027-06-06", us.dates)).toBe("May 29 – Jun 6");
    expect(formatRange("2027-12-25", "2028-01-03", uk.dates)).toBe("25 Dec – 3 Jan 2028");
  });
});

describe("formatDays", () => {
  it("writes a lone day with its weekday and following days as one range, joined in the page's language", () => {
    expect(formatDays(["2027-01-04"], it_.dates, it_.list)).toBe("lunedì 4 gen");
    expect(formatDays(["2027-01-08", "2027-01-04", "2027-01-05", "2027-01-07"], it_.dates, it_.list)).toBe("4–5 gen e 7–8 gen");
    expect(formatDays(["2027-12-29", "2027-12-30", "2027-12-31"], uk.dates, uk.list)).toBe("29–31 Dec");
    expect(formatDays(["2027-03-30", "2027-04-02", "2027-04-05"], us.dates, us.list)).toBe("Tue Mar 30, Fri Apr 2, and Mon Apr 5");
  });
});
