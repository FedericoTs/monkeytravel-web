import jsPDF from "jspdf";
import type { PackingListExport, PackingListItemExport } from "./packing-list";

/**
 * The packing list as an A4 PDF to print or keep: title, dates, the model's note
 * in a labelled box, then each category with a box to tick beside every item,
 * its note under it and the essential ones marked. Every page ends with where
 * to make your own list.
 *
 * Loaded only when someone asks for the PDF: jsPDF is heavy.
 */

type Rgb = [number, number, number];
type Style = "normal" | "bold";

const INK: Rgb = [45, 52, 54];
const MUTED: Rgb = [99, 110, 114];
const ESSENTIAL: Rgb = [146, 64, 14];
const CORAL: Rgb = [255, 107, 107];
const WASH: Rgb = [244, 246, 248];

const MARGIN = 18;
const MM_PER_PT = 0.3528;
const LEADING = 1.3;
const BOX = 3.4;
const TEXT_INDENT = 6;

// Helvetica, the font every PDF reader has, holds Latin-1 only. jsPDF drops the
// punctuation past it and turns a whole line to noise at a letter past it
// (one "ł" garbles "Łódź Kraków"), so the text is brought into Latin-1 first.
const SWAPS: Record<string, string> = {
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-",
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
  "…": "...", "•": "-", "‣": "-", "⁃": "-", "●": "-",
  "€": "EUR", "™": "TM", "→": "->", "←": "<-", "≤": "<=", "≥": ">=", "≈": "~",
  " ": " ", " ": " ", " ": " ", " ": " ", " ": " ", " ": " ", "​": "",
  "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "Ħ": "H", "ħ": "h", "ı": "i",
  "Œ": "OE", "œ": "oe", "ƒ": "f",
};

/** The text as Helvetica can write it: Latin-1 kept, punctuation swapped, accents past Latin-1 dropped, the rest left out. */
export function pdfSafe(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 10 || (code >= 32 && code < 127) || (code >= 160 && code <= 255)) {
      out += ch;
    } else if (code === 9) {
      out += " ";
    } else if (ch in SWAPS) {
      out += SWAPS[ch];
    } else if (code > 255) {
      const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
      if (base && [...base].every((c) => (c.codePointAt(0) ?? 0) <= 255)) out += base;
    }
  }
  return out.replace(/[ \t ]{2,}/g, " ").trim();
}

/** "packing-list-lisbon-portugal.pdf", from the page's word for it and the place. */
export function packingListFileName(stem: string, place: string): string {
  const slug = (value: string) =>
    pdfSafe(value)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const head = slug(stem) || "packing-list";
  const tail = slug(place).slice(0, 40).replace(/-+$/, "");
  return tail ? `${head}-${tail}.pdf` : `${head}.pdf`;
}

export function packingListPdf(list: PackingListExport): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const width = pageWidth - MARGIN * 2;
  const bottom = pageHeight - MARGIN - 8;
  let y = MARGIN;

  const setType = (size: number, style: Style, color: Rgb) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
  };
  const lines = (text: string, size: number, style: Style, maxWidth: number): string[] => {
    setType(size, style, INK);
    return doc.splitTextToSize(pdfSafe(text), maxWidth) as string[];
  };
  const height = (count: number, size: number) => count * size * MM_PER_PT * LEADING;
  const write = (text: string[], x: number, top: number, size: number, style: Style, color: Rgb, align: "left" | "right" = "left") => {
    setType(size, style, color);
    doc.text(text, x, top, { baseline: "top", lineHeightFactor: LEADING, align });
  };
  const room = (needed: number) => {
    if (y + needed > bottom) {
      doc.addPage();
      y = MARGIN;
    }
  };

  const title = lines(pdfSafe(list.place) ? list.title : list.titleWithoutPlace, 20, "bold", width);
  write(title, MARGIN, y, 20, "bold", INK);
  y += height(title.length, 20);
  if (list.dates) {
    const dates = lines(list.dates, 11, "normal", width);
    y += 1;
    write(dates, MARGIN, y, 11, "normal", MUTED);
    y += height(dates.length, 11);
  }
  y += 3;
  doc.setDrawColor(CORAL[0], CORAL[1], CORAL[2]);
  doc.setLineWidth(0.8);
  doc.line(MARGIN, y, MARGIN + 24, y);
  y += 7;

  if (list.note?.text) {
    const label = lines(list.note.label, 8, "bold", width - 8);
    const text = lines(list.note.text, 9.5, "normal", width - 8);
    const box = 3 + height(label.length, 8) + 1.5 + height(text.length, 9.5) + 3;
    room(box);
    doc.setFillColor(WASH[0], WASH[1], WASH[2]);
    doc.roundedRect(MARGIN, y, width, box, 2, 2, "F");
    write(label, MARGIN + 4, y + 3, 8, "bold", MUTED);
    write(text, MARGIN + 4, y + 3 + height(label.length, 8) + 1.5, 9.5, "normal", INK);
    y += box + 7;
  }

  const layout = (item: PackingListItemExport) => {
    setType(8, "bold", ESSENTIAL);
    const essential = item.essential ? pdfSafe(list.essentialLabel) : "";
    const essentialWidth = essential ? doc.getTextWidth(essential) + 4 : 0;
    const name = lines(item.name, 11, "bold", width - TEXT_INDENT - essentialWidth);
    const note = item.note ? lines(item.note, 9, "normal", width - TEXT_INDENT) : [];
    const tall = height(name.length, 11) + (note.length ? 0.6 + height(note.length, 9) : 0) + 2.8;
    return { essential, name, note, tall };
  };

  for (const category of list.categories) {
    if (category.items.length === 0) continue;
    const heading = lines(category.label, 13, "bold", width);
    const first = layout(category.items[0]);
    // A heading never ends a page alone: it goes with its first item.
    room(height(heading.length, 13) + 2 + first.tall);
    write(heading, MARGIN, y, 13, "bold", INK);
    y += height(heading.length, 13) + 2;
    for (const item of category.items) {
      const at = layout(item);
      room(at.tall);
      doc.setDrawColor(INK[0], INK[1], INK[2]);
      doc.setLineWidth(0.3);
      doc.rect(MARGIN, y + 0.5, BOX, BOX);
      write(at.name, MARGIN + TEXT_INDENT, y, 11, "bold", INK);
      if (at.essential) write([at.essential], pageWidth - MARGIN, y + 0.6, 8, "bold", ESSENTIAL, "right");
      if (at.note.length) write(at.note, MARGIN + TEXT_INDENT, y + height(at.name.length, 11) + 0.6, 9, "normal", MUTED);
      y += at.tall;
    }
    y += 4;
  }

  const footer = pdfSafe(list.footer);
  const url = footer.match(/https?:\/\/\S+/)?.[0];
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    const top = pageHeight - MARGIN + 2;
    write([footer], MARGIN, top, 8, "normal", MUTED);
    if (url) doc.link(MARGIN, top - 1, doc.getTextWidth(footer), 5, { url });
    if (pages > 1) write([`${page}/${pages}`], pageWidth - MARGIN, top, 8, "normal", MUTED, "right");
  }
  return doc;
}
