import { describe, expect, it } from "vitest";
import type jsPDF from "jspdf";
import type { PackingListExport } from "./packing-list";
import { packingListFileName, packingListPdf, pdfSafe } from "./packing-list-pdf";

/** The packing list's PDF holds what the page showed, in letters the PDF's font can draw, page after page. */

const list = (over: Partial<PackingListExport> = {}): PackingListExport => ({
  place: "Roma",
  title: "La tua lista per Roma",
  titleWithoutPlace: "La tua lista bagaglio",
  dates: "10–12 mag 2027",
  note: { label: "Suggerimento IA: verifica quanto riguarda il meteo", text: "A maggio le serate sono fresche." },
  categories: [
    { label: "Documenti", items: [{ name: "Carta d'identità", essential: true }] },
    { label: "Elettronica", items: [{ name: "Caricabatterie", note: "Prese tipo F/L" }] },
  ],
  essentialLabel: "Essenziale",
  footer: "Crea la tua lista: https://monkeytravel.app/it/tools/packing-list",
  ...over,
});

// Each page's drawing, in page order: the text sits in it as "(line) Tj".
const pages = (doc: jsPDF): string[] => [...doc.output().matchAll(/stream\r?\n([\s\S]*?)endstream/g)].map((m) => m[1]);
const pageOf = (doc: jsPDF, line: string): number => pages(doc).findIndex((page) => page.includes(`(${line})`));
// Every line's baseline, page by page, in points up from the page's foot: jsPDF writes "<leading> TL",
// "x y Td" and "(line) Tj" for a block's first line, then "T* (line) Tj" one leading lower for each next one.
const baselines = (doc: jsPDF) =>
  pages(doc).map((page) =>
    [...page.matchAll(/([\d.]+) TL[\s\S]*?[\d.]+ ([\d.]+) Td([\s\S]*?)ET/g)].flatMap(([, leading, y, ops]) =>
      [...ops.matchAll(/\((.*?)\) Tj/g)].map(([, text], i) => ({ text, y: Number(y) - i * Number(leading) })),
    ),
  );
const MM = 1 / 0.3528;

describe("pdfSafe", () => {
  it("keeps the accents of the page's languages", () => {
    expect(pdfSafe("Crème solaire, ñ, ç, ã, ü, à, ß")).toBe("Crème solaire, ñ, ç, ã, ü, à, ß");
  });

  it("swaps the punctuation the font lacks for its plain form", () => {
    expect(pdfSafe("Adattatore – tipo L … “spina” l’ombrello €20 • fine")).toBe(
      'Adattatore - tipo L ... "spina" l\'ombrello EUR20 - fine',
    );
  });

  it("writes letters past the font without their accent", () => {
    expect(pdfSafe("Łódź, Tōkyō, Œuvre, İstanbul")).toBe("Lódz, Tokyo, OEuvre, Istanbul");
  });

  it("leaves out what the font can't draw at all, and the gap it leaves", () => {
    expect(pdfSafe("Crema solare 🧴 per 東京 Tokyo")).toBe("Crema solare per Tokyo");
  });

  it("turns a tab into a space and keeps line breaks", () => {
    expect(pdfSafe("a\tb\nc")).toBe("a b\nc");
  });

  it("gives nothing outside Latin-1", () => {
    const out = pdfSafe("Αθήνα Москва 東京 — São Paulo… ✈️ 🧳 Łódź Œ ½ °C");
    expect([...out].every((c) => (c.codePointAt(0) ?? 0) <= 255)).toBe(true);
    expect(out).toContain("São Paulo...");
  });
});

describe("packingListFileName", () => {
  it("is the page's word for it and the place", () => {
    expect(packingListFileName("lista-bagaglio", "Roma, Italia")).toBe("lista-bagaglio-roma-italia.pdf");
    expect(packingListFileName("packing-list", "São Paulo")).toBe("packing-list-sao-paulo.pdf");
  });

  it("is the word alone when the place has no letters to write", () => {
    expect(packingListFileName("packing-list", "東京")).toBe("packing-list.pdf");
  });

  it("keeps a long place to forty letters, without a dash at its end", () => {
    expect(packingListFileName("packing-list", "Llanfairpwllgwyngyll gogerychwyrndrobwll llantysilio")).toBe(
      "packing-list-llanfairpwllgwyngyll-gogerychwyrndrobwll.pdf",
    );
    expect(packingListFileName("packing-list", "Abcdefghij abcdefghij abcdefghij abcdef xyz")).toBe(
      "packing-list-abcdefghij-abcdefghij-abcdefghij-abcdef.pdf",
    );
  });

  it("falls back to a plain word when the page's word is empty", () => {
    expect(packingListFileName("", "Roma")).toBe("packing-list-roma.pdf");
  });
});

describe("packingListPdf", () => {
  it("holds the title, dates, note, categories, items, their notes, the essential mark and where to make one", () => {
    const raw = packingListPdf(list()).output();
    for (const line of [
      "La tua lista per Roma",
      "10-12 mag 2027",
      "Suggerimento IA: verifica quanto riguarda il meteo",
      "A maggio le serate sono fresche.",
      "Documenti",
      "Carta d'identità",
      "Essenziale",
      "Elettronica",
      "Caricabatterie",
      "Prese tipo F/L",
      "Crea la tua lista: https://monkeytravel.app/it/tools/packing-list",
    ])
      expect(raw, line).toContain(`(${line})`);
  });

  it("links the last line to the page", () => {
    expect(packingListPdf(list()).output()).toContain("/URI (https://monkeytravel.app/it/tools/packing-list)");
  });

  it("is titled without the place when the place can't be written", () => {
    const raw = packingListPdf(list({ place: "東京", title: "La tua lista per 東京" })).output();
    expect(raw).toContain("(La tua lista bagaglio)");
    expect(raw).not.toContain("La tua lista per");
  });

  it("marks only the essential items", () => {
    const raw = packingListPdf(
      list({ categories: [{ label: "Documenti", items: [{ name: "Passaporto" }, { name: "Biglietti" }] }] }),
    ).output();
    expect(raw).not.toContain("(Essenziale)");
  });

  it("leaves out a category with nothing in it", () => {
    const raw = packingListPdf(list({ categories: [{ label: "Salute", items: [] }, { label: "Altro", items: [{ name: "Ombrello" }] }] })).output();
    expect(raw).not.toContain("(Salute)");
    expect(raw).toContain("(Ombrello)");
  });

  it("has no note box when the model gave no note", () => {
    const raw = packingListPdf(list({ note: undefined })).output();
    expect(raw).not.toContain("Suggerimento IA");
    expect(raw).toContain("(Carta d'identità)");
  });

  it("writes a place past the font's letters without garbling the line", () => {
    const raw = packingListPdf(list({ place: "Łódź", title: "La tua lista per Łódź" })).output();
    expect(raw).toContain("(La tua lista per Lódz)");
  });

  it("goes on to more pages, each with where to make one and its number", () => {
    const items = Array.from({ length: 90 }, (_, i) => ({ name: `Cosa ${i + 1}`, note: "Una nota breve" }));
    const doc = packingListPdf(list({ categories: [{ label: "Altro", items }] }));
    const all = pages(doc);
    expect(all.length).toBeGreaterThan(2);
    all.forEach((page, i) => {
      expect(page).toContain("(Crea la tua lista: https://monkeytravel.app/it/tools/packing-list)");
      expect(page).toContain(`(${i + 1}/${all.length})`);
    });
    expect(pageOf(doc, "Cosa 90")).toBe(all.length - 1);
  });

  it("numbers no page when there is only one", () => {
    const all = pages(packingListPdf(list()));
    expect(all).toHaveLength(1);
    expect(all[0]).not.toContain("(1/1)");
  });

  it("never leaves a category's name alone at the foot of a page", () => {
    for (let count = 30; count <= 75; count++) {
      const before = Array.from({ length: count }, (_, i) => ({ name: `Cosa ${i + 1}` }));
      const doc = packingListPdf(
        list({ note: undefined, categories: [{ label: "Prima", items: before }, { label: "Seconda", items: [{ name: "Ultima cosa" }] }] }),
      );
      expect(pageOf(doc, "Seconda"), `${count} items before`).toBe(pageOf(doc, "Ultima cosa"));
    }
  });

  it("never splits an item from its note", () => {
    for (let count = 20; count <= 45; count++) {
      const items = Array.from({ length: count }, (_, i) => ({ name: `Cosa ${i + 1}`, note: `Nota ${i + 1}` }));
      const doc = packingListPdf(list({ categories: [{ label: "Altro", items }] }));
      for (let i = 1; i <= count; i++) expect(pageOf(doc, `Nota ${i}`), `item ${i} of ${count}`).toBe(pageOf(doc, `Cosa ${i}`));
    }
  });

  it("keeps every item, long notes and all, clear of the line at the foot of the page", () => {
    for (let count = 15; count <= 40; count++) {
      const long = "una nota che va avanti per tre righe intere. ".repeat(6);
      const items = Array.from({ length: count }, (_, i) => ({ name: `Cosa ${i + 1}`, note: `Nota ${i + 1}: ${long}` }));
      for (const lines of baselines(packingListPdf(list({ categories: [{ label: "Altro", items }] })))) {
        const foot = lines.find((line) => line.text.startsWith("Crea la tua lista"));
        expect(foot, `${count} items: a page without its foot line`).toBeDefined();
        for (const line of lines.filter((l) => l !== foot && !/^\d+\/\d+$/.test(l.text)))
          expect(line.y - foot!.y, `${count} items: "${line.text.slice(0, 24)}"`).toBeGreaterThan(8 * MM);
      }
    }
  });
});
