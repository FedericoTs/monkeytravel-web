import { describe, expect, it } from "vitest";
import { licenceUrl } from "./wikimedia-credit";

/** The licence a photo's credit links to, from the licence's short name on Commons. */

describe("the licence a credit links", () => {
  it("is the licence itself on creativecommons.org, whatever its version or country", () => {
    expect(licenceUrl("CC BY-SA 4.0")).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(licenceUrl("CC BY 2.0")).toBe("https://creativecommons.org/licenses/by/2.0/");
    expect(licenceUrl("CC BY 2.5")).toBe("https://creativecommons.org/licenses/by/2.5/");
    expect(licenceUrl(" cc by-sa 3.0 DE ")).toBe("https://creativecommons.org/licenses/by-sa/3.0/de/");
    expect(licenceUrl("CC BY-SA 3.0 igo")).toBe("https://creativecommons.org/licenses/by-sa/3.0/igo/");
    expect(licenceUrl("CC BY 4")).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(licenceUrl("CC0")).toBe("https://creativecommons.org/publicdomain/zero/1.0/");
  });

  it("is none for public domain, or for a name it doesn't know", () => {
    for (const name of ["Public domain", "PD-US", "CC BY-NC 4.0", "GFDL", ""]) expect(licenceUrl(name), name).toBeNull();
  });
});
