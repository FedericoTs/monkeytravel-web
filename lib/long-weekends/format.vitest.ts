import { describe, expect, it } from "vitest";
import { COPY } from "./copy";
import { formatDay, formatDays, formatLongDay, formatRange } from "./format";

/** Dates written as each page's readers write them, from fixed names, so the server and the browser agree. */

const it_ = COPY["ponti-2027"];
const us = COPY["long-weekends-2027"];
const uk = COPY["bank-holidays-2027"];
const es = COPY["puentes-2027"];
const br = COPY["feriados-prolongados-2027"];

describe("formatDay and formatLongDay", () => {
  it("write the weekday with the day, in each page's order", () => {
    expect(formatDay("2027-06-02", it_.dates)).toBe("mer 2 giu");
    expect(formatDay("2027-06-02", us.dates)).toBe("Wed Jun 2");
    expect(formatDay("2027-06-02", uk.dates)).toBe("Wed 2 Jun");
    expect(formatLongDay("2027-06-02", it_.dates)).toBe("mercoledì 2 giugno");
    expect(formatLongDay("2027-06-02", es.dates)).toBe("miércoles 2 de junio");
    expect(formatLongDay("2027-06-02", br.dates)).toBe("quarta-feira, 2 de junho");
    expect(formatLongDay("2027-06-02", us.dates)).toBe("Wednesday, June 2");
    expect(formatLongDay("2027-06-02", uk.dates)).toBe("Wednesday 2 June");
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
    expect(formatDays(["2027-01-04"], it_.dates, it_.list)).toBe("lun 4 gen");
    expect(formatDays(["2027-01-08", "2027-01-04", "2027-01-05", "2027-01-07"], it_.dates, it_.list)).toBe("4–5 gen e 7–8 gen");
    expect(formatDays(["2027-12-29", "2027-12-30", "2027-12-31"], uk.dates, uk.list)).toBe("29–31 Dec");
    expect(formatDays(["2027-03-30", "2027-04-02", "2027-04-05"], us.dates, us.list)).toBe("Tue Mar 30, Fri Apr 2, and Mon Apr 5");
  });
});
