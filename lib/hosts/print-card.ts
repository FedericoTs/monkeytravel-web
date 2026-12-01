/**
 * Prints a host's card on its own: a copy of the card goes into a hidden frame with a page of its own and is printed
 * from there, so nothing else of the site reaches the paper and the card never runs onto a blank second page.
 */

/** The card on paper: about postcard width, the code big enough to read from a hand's length. */
export const CARD_PRINT_CSS = `
@page { margin: 12mm; }
html, body { margin: 0; background: #ffffff; }
body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #111111; }
.host-card { box-sizing: border-box; width: 105mm; margin: 0 auto; padding: 9mm 8mm; border: 0.3mm solid #8a8a8a; border-radius: 4mm; text-align: center; break-inside: avoid; }
.host-card-title { font-size: 17pt; font-weight: 700; line-height: 1.25; margin: 0 0 5mm; }
.host-card-code { display: block; width: 58mm; height: 58mm; margin: 0 auto 5mm; }
.host-card-body { font-size: 11pt; line-height: 1.45; margin: 0; }
.host-card-site { font-size: 9pt; color: #555555; margin: 4mm 0 0; }
`;

/** The same card as an A4 poster for a reception desk or a hallway: the code readable from a step away. */
export const POSTER_PRINT_CSS = `
@page { size: A4 portrait; margin: 15mm; }
html, body { margin: 0; background: #ffffff; }
body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #111111; }
.host-card { box-sizing: border-box; width: 170mm; margin: 0 auto; padding: 16mm 14mm; border: 0.5mm solid #8a8a8a; border-radius: 6mm; text-align: center; break-inside: avoid; }
.host-card-title { font-size: 34pt; font-weight: 700; line-height: 1.2; margin: 0 0 10mm; }
.host-card-code { display: block; width: 120mm; height: 120mm; margin: 0 auto 10mm; }
.host-card-body { font-size: 18pt; line-height: 1.4; margin: 0; }
.host-card-site { font-size: 13pt; color: #555555; margin: 8mm 0 0; }
`;

/** How long a frame waits for the print dialog to close before it goes anyway. */
const FRAME_LIFE_MS = 60_000;

/**
 * Prints `card` alone. `print` opens the dialog for the frame's window (a test passes its own). The frame goes once
 * printing is over, or after a minute where a browser never says so.
 */
export function printCard(
  card: HTMLElement,
  doc: Document = document,
  print: (view: Window) => void = (view) => view.print(),
  /** The page's styles: the card (CARD_PRINT_CSS) or the poster (POSTER_PRINT_CSS). */
  css: string = CARD_PRINT_CSS
): void {
  const frame = doc.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  doc.body.appendChild(frame);
  const page = frame.contentDocument;
  const view = frame.contentWindow;
  if (!page || !view) {
    frame.remove();
    return;
  }
  const style = page.createElement("style");
  style.textContent = css;
  page.head.appendChild(style);
  page.body.appendChild(page.importNode(card, true));
  const done = () => frame.remove();
  view.addEventListener("afterprint", done, { once: true });
  doc.defaultView?.setTimeout(done, FRAME_LIFE_MS);
  print(view);
}
