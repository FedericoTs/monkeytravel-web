/**
 * A host's link as a QR code, for a card in the welcome book or on the fridge: guests point their phone's camera at
 * it and the link opens. The code itself comes from qrcode-generator; this draws it, a module (one square of the code)
 * per unit, row by row, with the empty margin every reader needs around it.
 */
import qrcode from "qrcode-generator";

/** The empty margin around the code, in modules: four is what the QR standard asks for. */
export const QUIET = 4;

/**
 * The code's modules for the text, true where dark, as rows of columns. Error correction M: a smudge or a fold on a
 * printed card still reads, and a long link stays a size a phone reads from a hand's length.
 */
export function qrModules(text: string): boolean[][] {
  const code = qrcode(0, "M");
  code.addData(text, "Byte");
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => code.isDark(row, col)));
}

/** The width and height of the drawing, margins included, in modules. */
export function qrSide(modules: boolean[][]): number {
  return modules.length + 2 * QUIET;
}

/** An SVG path with one unit square per dark module, after the margin: x is the module's column, y its row. */
export function qrPath(modules: boolean[][]): string {
  const squares: string[] = [];
  modules.forEach((cells, row) =>
    cells.forEach((dark, col) => {
      if (dark) squares.push(`M${col + QUIET} ${row + QUIET}h1v1h-1z`);
    })
  );
  return squares.join("");
}

/** The code drawn on a canvas, `scale` pixels a module: white everywhere, black squares for the dark modules. */
export function drawQr(
  context: Pick<CanvasRenderingContext2D, "fillStyle" | "fillRect">,
  modules: boolean[][],
  scale: number
): void {
  const side = qrSide(modules) * scale;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, side, side);
  context.fillStyle = "#000000";
  modules.forEach((cells, row) =>
    cells.forEach((dark, col) => {
      if (dark) context.fillRect((col + QUIET) * scale, (row + QUIET) * scale, scale, scale);
    })
  );
}

/** A file name for the saved code, from the place's name: "qr-casa-lucia.png". */
export function qrFileName(place: string): string {
  const words = place
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `qr-${words || "monkeytravel"}.png`;
}
