/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { googlePhotoCredit } from "./photo-credit";

const PROFILE = "https://maps.google.com/maps/contrib/1234567890";
const ON_MAPS = "https://www.google.com/maps/place//data=!3m4!1e2!3m2!1sphoto!2e10";

describe("googlePhotoCredit", () => {
  it("keeps every author with a profile link, and the photo's own page on Google Maps", () => {
    const credit = googlePhotoCredit({
      authorAttributions: [
        { displayName: "Ana Pereira", uri: PROFILE },
        { displayName: "João Silva", uri: `${PROFILE}9` },
      ],
      googleMapsUri: ON_MAPS,
    });
    expect(credit).toEqual({
      attribution: "Ana Pereira",
      authors: [
        { name: "Ana Pereira", uri: PROFILE },
        { name: "João Silva", uri: `${PROFILE}9` },
      ],
      mapsUri: ON_MAPS,
    });
  });

  it("credits Google when no author is given", () => {
    expect(googlePhotoCredit({ authorAttributions: [] })).toEqual({ attribution: "Google", authors: [], mapsUri: undefined });
    expect(googlePhotoCredit({})).toEqual({ attribution: "Google", authors: [], mapsUri: undefined });
  });

  it("drops an author with no name, and a link that isn't a web address", () => {
    const credit = googlePhotoCredit({
      authorAttributions: [
        { displayName: "", uri: PROFILE },
        { displayName: "Ana Pereira", uri: "javascript:alert(1)" },
        { displayName: "Rui Costa" },
      ],
      googleMapsUri: "http://www.google.com/maps/place/plain",
    });
    expect(credit.authors).toEqual([{ name: "Ana Pereira", uri: undefined }, { name: "Rui Costa", uri: undefined }]);
    expect(credit.attribution).toBe("Ana Pereira");
    expect(credit.mapsUri).toBeUndefined();
  });

  it("trims names, and the first named author is the short credit", () => {
    const credit = googlePhotoCredit({ authorAttributions: [{ displayName: "  Ana Pereira " }] });
    expect(credit.attribution).toBe("Ana Pereira");
    expect(credit.authors).toEqual([{ name: "Ana Pereira", uri: undefined }]);
  });
});
