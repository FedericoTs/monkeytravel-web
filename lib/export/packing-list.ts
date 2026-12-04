/**
 * A packing list as the traveller sees it on the page, ready to leave it: as
 * plain text for the share sheet (WhatsApp, mail, notes), or as a PDF
 * (./packing-list-pdf, loaded only when someone asks for one).
 *
 * Both carry the whole list with nothing ticked: it's a list to pack from.
 */

export interface PackingListItemExport {
  name: string;
  note?: string;
  essential?: boolean;
}

export interface PackingListExport {
  /** Where the trip goes, as typed: the PDF's file name. */
  place: string;
  /** "Your Lisbon packing list", in the page's language. */
  title: string;
  /** The title for when the place can't be written in the PDF's font. */
  titleWithoutPlace: string;
  /** The trip's dates, already in the page's language. */
  dates: string;
  /** The model's note on the trip, with the label that says what it is. */
  note?: { label: string; text: string };
  categories: { label: string; items: PackingListItemExport[] }[];
  /** The word the page shows beside an essential item. */
  essentialLabel: string;
  /** The last line: where to make your own list. */
  footer: string;
}

/** The list as text: title, dates, the note, each category with its items, then where to make one. */
export function packingListText(list: PackingListExport): string {
  const lines = [list.title];
  if (list.dates) lines.push(list.dates);
  lines.push("");
  if (list.note?.text) lines.push(`${list.note.label}: ${list.note.text}`, "");
  for (const category of list.categories) {
    if (category.items.length === 0) continue;
    lines.push(category.label);
    for (const item of category.items) {
      const essential = item.essential ? ` (${list.essentialLabel})` : "";
      const note = item.note ? `: ${item.note}` : "";
      lines.push(`- ${item.name}${essential}${note}`);
    }
    lines.push("");
  }
  lines.push(list.footer);
  return lines.join("\n");
}
