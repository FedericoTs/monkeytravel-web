import { describe, expect, it } from "vitest";
import qrcode from "qrcode-generator";
import { QUIET, drawQr, qrFileName, qrModules, qrPath, qrSide } from "./qr-code";

/** A host's link drawn as the library's code, square for square, never mirrored or shifted. */

const LINK = "https://monkeytravel.app/guests/example-flat-rome?s=Example+flat&a=Trastevere&c=Rome%2C+Italy&t=Mercato+di+Testaccio";

function reference(text: string) {
  const code = qrcode(0, "M");
  code.addData(text, "Byte");
  code.make();
  return code;
}

describe("qrModules", () => {
  it("is the library's code at error correction M, row by row and column by column", () => {
    const modules = qrModules(LINK);
    const code = reference(LINK);
    expect(modules).toHaveLength(code.getModuleCount());
    for (let row = 0; row < modules.length; row++) {
      expect(modules[row]).toHaveLength(modules.length);
      for (let col = 0; col < modules.length; col++) expect(modules[row][col], `${row},${col}`).toBe(code.isDark(row, col));
    }
  });

  it("has the three corner squares a reader looks for, and none in the fourth corner", () => {
    const modules = qrModules(LINK);
    const n = modules.length;
    // A finder pattern's outer ring is dark along its top row; the module inside the ring's corner is light.
    for (const [top, left] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      for (let k = 0; k < 7; k++) expect(modules[top][left + k]).toBe(true);
      expect(modules[top + 1][left + 1]).toBe(false);
      expect(modules[top + 3][left + 3]).toBe(true);
    }
    expect([0, 1, 2, 3, 4, 5, 6].every((k) => modules[n - 7][n - 7 + k])).toBe(false);
  });

  it("grows with the link, and a longer link still fits a printed card", () => {
    expect(qrModules("https://monkeytravel.app").length).toBe(25);
    const long = `${LINK}${"&t=Somewhere+worth+a+visit".repeat(5)}`;
    expect(qrModules(long).length).toBeLessThanOrEqual(73);
  });
});

describe("qrPath and qrSide", () => {
  it("draws one square per dark module at its column and row, after the margin", () => {
    const modules = [
      [true, false],
      [false, true],
    ];
    expect(qrSide(modules)).toBe(2 + 2 * QUIET);
    expect(qrPath(modules)).toBe(`M${QUIET} ${QUIET}h1v1h-1zM${QUIET + 1} ${QUIET + 1}h1v1h-1z`);
  });

  it("puts a square in the top row's last column at x of that column, not its row", () => {
    const modules = [
      [false, true],
      [false, false],
    ];
    expect(qrPath(modules)).toBe(`M${QUIET + 1} ${QUIET}h1v1h-1z`);
  });

  it("draws every dark module of a real code", () => {
    const modules = qrModules(LINK);
    const dark = modules.flat().filter(Boolean).length;
    expect(qrPath(modules).match(/h1v1h-1z/g)).toHaveLength(dark);
  });
});

describe("drawQr", () => {
  it("whitens the whole canvas, then paints each dark module black at its column and row", () => {
    const calls: Array<[string, number, number, number, number]> = [];
    const context = {
      fillStyle: "" as string | CanvasGradient | CanvasPattern,
      fillRect(x: number, y: number, w: number, h: number) {
        calls.push([String(this.fillStyle), x, y, w, h]);
      },
    };
    drawQr(context, [
      [false, true],
      [false, false],
    ], 10);
    const side = (2 + 2 * QUIET) * 10;
    expect(calls).toEqual([
      ["#ffffff", 0, 0, side, side],
      ["#000000", (QUIET + 1) * 10, QUIET * 10, 10, 10],
    ]);
  });
});

describe("qrFileName", () => {
  it.each([
    ["Casa Lucia", "qr-casa-lucia.png"],
    ["Pousada São João", "qr-pousada-sao-joao.png"],
    ["  B&B «Il Pozzo»  ", "qr-b-b-il-pozzo.png"],
    ["", "qr-monkeytravel.png"],
    ["山の家", "qr-monkeytravel.png"],
    ["A very long name for a small guesthouse by the sea", "qr-a-very-long-name-for-a-small-guesthouse.png"],
  ])("%s -> %s", (place, name) => {
    expect(qrFileName(place)).toBe(name);
  });
});
