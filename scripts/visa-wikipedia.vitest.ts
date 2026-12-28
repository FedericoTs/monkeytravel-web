/** @vitest-environment node */
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, without types
import { daysOf, readVisaPage, ruleWords, statusOf, withOfficialRules } from "./visa-wikipedia.mjs";

const table = (rows: string[], heading = "! Country\n! Visa requirement\n! Allowed stay\n! Notes") =>
  `Text.\n{| class="wikitable"\n|-\n${heading}\n|-\n${rows.join("\n|-\n")}\n|}\n`;
const read = (...rows: string[]) => readVisaPage(table(rows), "IT");

describe("a table of visa rules", () => {
  it("reads the rule and the stay of each country", () => {
    const { cells, unknown } = read(
      "| {{flag|Albania}}\n| {{yes|Visa not required}}<ref>{{Timatic|nationality=IT|destination=AL}}</ref>\n| 90 days\n| \n* ID card valid.",
      "| {{flag|India}}\n| data-sort-value=\"3\" {{yes2|eVisa}}\n| data-sort-value=\"30\" | 30 days\n|",
      "| {{flag|United States}}\n| {{yes|{{sort|Visa not required|[[Visa Waiver Program]]}}}}\n| 90 days\n|",
      "| {{flag|Côte d'Ivoire}}\n| {{no|Visa required}}\n| 90 days\n|",
    );
    expect(cells).toEqual({
      AL: { status: "visa free", days: 90 },
      IN: { status: "e-visa", days: 30 },
      US: { status: "eta", days: 90 },
      CI: { status: "visa required" },
    });
    expect(unknown).toEqual([]);
  });

  it("takes a country's own row, not a part of it, a later table or the passport's own country", () => {
    const { cells } = readVisaPage(
      table(["| {{flagicon|China}} [[Tibet]]\n| {{yes-no|TTP required}}\n|", "| {{flag|People's Republic of China|name=China}}\n| {{yes|Visa not required}}\n| 30 days\n|", "| {{flag|Italy}}\n| {{no|Visa required}}\n|"]) +
        table(["| {{flag|China}}\n| {{no|Visa required}}\n|", "| {{flag|Taiwan}}\n| {{yes|Visa not required}}\n| for 90 days"], "! Territory\n! Conditions of access\n! Notes") +
        table(["| {{flag|Japan}}\n| {{yes|Visa not required}}\n| 90 days"], "! Country\n! Passports issued"),
      "IT",
    );
    expect(cells).toEqual({ CN: { status: "visa free", days: 30 }, TW: { status: "visa free" } });
  });

  it("reads words it doesn't know as visa required, and says so", () => {
    const { cells, unknown } = read("| {{flag|Peru}}\n| {{yes|Some new scheme}}\n| 90 days\n|");
    expect(cells).toEqual({ PE: { status: "visa required" } });
    expect(unknown).toEqual(["PE: some new scheme"]);
  });
});

describe("the words of a rule", () => {
  it.each([
    ["Visa not required", "visa free"],
    ["Freedom of movement", "visa free"],
    ["Visa on arrival", "visa on arrival"],
    ["Free Visitor's Permit on arrival", "visa on arrival"],
    ["Electronic Travel Authorisation", "eta"],
    ["eTA / Visa not required", "eta"],
    ["[[eVisitor]]", "eta"],
    ["K-ETA", "eta"],
    ["ETA / Visa on arrival", "eta"],
    ["Electronic Border System", "eta"],
    ["eVisa / Visa on arrival", "visa on arrival"],
    ["e-VOA", "e-visa"],
    ["e-VOA / Visa on arrival", "visa on arrival"],
    ["Online Visa", "e-visa"],
    ["ETA / Online Visa", "e-visa"],
    ["Visa not required / eVisa", "visa free"],
    ["Visa not required (conditional) / eVisa", "e-visa"],
    ["Visa not required (conditional)", "visa required"],
    ["Visa on arrival (conditional)", "visa required"],
    ["Visa required / eVisa (conditional)", "visa required"],
    ["Visa required", "visa required"],
    ["Tourist card required", "visa required"],
    ["Admission refused", "no admission"],
    ["Visa required / Admission refused", "no admission"],
    ["Admission refused / Travel illegal under Israeli law", "no admission"],
    ["eVisa Travel banned", "e-visa"],
  ])("%s is %s", (words, status) => {
    expect(statusOf(ruleWords(`{{yes|${words}}}`))).toBe(status);
  });

  it("knows nothing of an empty rule", () => {
    expect(statusOf("")).toBeNull();
  });
});

describe("the stay a cell gives", () => {
  it.each([
    ["90 days", 90],
    ["3 months", 90],
    ["1 year", 365],
    ["up to 30 days", 30],
    ["60 days / 30 days", 30],
    ["90 days within any 180 days", 90],
    ["{{sort|030|30 days}}", 30],
    ["data-sort-value=\"60\" | 30 days", 30],
    ["24 months", undefined],
    ["Unlimited", undefined],
    ["Passport valid for 6 months", undefined],
    ["", undefined],
  ])("%s is %s", (cell, days) => {
    expect(daysOf(cell)).toBe(days);
  });
});

describe("what a government publishes itself", () => {
  const cell = (status: string, days?: number) => ({ status, ...(days ? { days } : {}) });
  const matrix = { IT: { TH: cell("visa free", 60), IT: -1 }, MX: { TH: cell("visa free", 60) }, SY: { TH: cell("visa required") }, TH: { TH: -1 }, FR: {} };
  const rules = [{ from: ["IT", "TH", "FR"], status: "visa free", days: 30 }, { from: "others", was: ["visa free"], status: "e-visa" }];

  it("goes over the table, and leaves what it doesn't name", () => {
    expect(withOfficialRules(matrix, [{ to: "TH", rules }], "2027-01-01")).toEqual({
      IT: { TH: cell("visa free", 30), IT: -1 }, MX: { TH: cell("e-visa") }, SY: { TH: cell("visa required") }, TH: { TH: -1 }, FR: {},
    });
    expect(matrix.IT.TH).toEqual(cell("visa free", 60));
  });

  it("keeps the table's stay up to a limit, and drops it when a visa is required", () => {
    const limited = (rule: object) => withOfficialRules(matrix, [{ to: "TH", rules: [{ from: ["IT"], ...rule }] }], "2027-01-01").IT.TH;
    expect(limited({ status: "visa free", atMost: 45 })).toEqual(cell("visa free", 45));
    expect(limited({ status: "visa free", atMost: 90 })).toEqual(cell("visa free", 60));
    expect(limited({ status: "visa required" })).toEqual(cell("visa required"));
  });

  it("stops after its last day", () => {
    const ending = [{ to: "TH", rules, until: "2027-12-31" }];
    expect(withOfficialRules(matrix, ending, "2027-12-31").IT.TH).toEqual(cell("visa free", 30));
    expect(withOfficialRules(matrix, ending, "2028-01-01").IT.TH).toEqual(cell("visa free", 60));
  });
});
