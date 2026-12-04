import { describe, expect, it } from "vitest";
import { packingListText, type PackingListExport } from "./packing-list";

/** The shared list is the list itself, as text anyone can read in a chat or a mail. */

const list = (over: Partial<PackingListExport> = {}): PackingListExport => ({
  place: "Lisboa",
  title: "Tu lista para Lisboa",
  titleWithoutPlace: "Tu lista de equipaje",
  dates: "10–14 may 2027",
  note: { label: "Sugerencia de IA", text: "Las tardes junto al río son frescas." },
  categories: [
    { label: "Documentos", items: [{ name: "Pasaporte", essential: true }, { name: "Reservas" }] },
    { label: "Salud", items: [] },
    { label: "Electrónica", items: [{ name: "Adaptador", note: "Enchufes tipo F" }] },
  ],
  essentialLabel: "Esencial",
  footer: "Crea tu propia lista: https://monkeytravel.app/es/tools/packing-list",
  ...over,
});

describe("packingListText", () => {
  it("is the title, the dates, the labelled note, each category with its items, then where to make one", () => {
    expect(packingListText(list())).toBe(
      [
        "Tu lista para Lisboa",
        "10–14 may 2027",
        "",
        "Sugerencia de IA: Las tardes junto al río son frescas.",
        "",
        "Documentos",
        "- Pasaporte (Esencial)",
        "- Reservas",
        "",
        "Electrónica",
        "- Adaptador: Enchufes tipo F",
        "",
        "Crea tu propia lista: https://monkeytravel.app/es/tools/packing-list",
      ].join("\n"),
    );
  });

  it("goes without the note and the dates when there are none", () => {
    const text = packingListText(list({ note: undefined, dates: "" }));
    expect(text.split("\n").slice(0, 3)).toEqual(["Tu lista para Lisboa", "", "Documentos"]);
    expect(text).not.toContain("Sugerencia");
  });

  it("goes without a note the model left empty", () => {
    expect(packingListText(list({ note: { label: "Sugerencia de IA", text: "" } }))).not.toContain("Sugerencia");
  });
});
