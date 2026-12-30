import { existsSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { cardSizedSrc } from "@/lib/img/proxyUrl";
import {
  atStoredWidth,
  authorKey,
  commonsPage,
  isWithdrawnUrl,
  readCredit,
  wikimediaCardSrc,
  wikimediaSheetSrc,
  wikimediaSrcSet,
  withCredit,
  withdrawnStandIn,
} from "./wikimedia-credit";

/**
 * A stored Wikimedia photo carries its credit in its URL, so every place that
 * shows it can credit it; cards and phones get its smaller stored copy.
 */

const credit = { author: "Basile Morin", license: "CC BY-SA 4.0", file: "Pedestrian road, Higashiyama-ku, Kyoto.jpg" };
const cover = withCredit("/api/images/wikimedia/0123456789abcdef0123-1920.jpg", credit);

describe("photo credits in the URL", () => {
  it("reads back what was attached", () => {
    expect(readCredit(cover)).toEqual(credit);
  });

  it("is null for any other photo", () => {
    expect(readCredit("/api/places/photo?name=places%2FX%2Fphotos%2FY&w=600&h=400")).toBeNull();
    expect(readCredit("https://images.pexels.com/photos/1/a.jpeg")).toBeNull();
    expect(readCredit(null)).toBeNull();
  });

  it("links the photo's Commons page", () => {
    expect(commonsPage(credit.file)).toBe(
      "https://commons.wikimedia.org/wiki/File:Pedestrian_road%2C_Higashiyama-ku%2C_Kyoto.jpg",
    );
  });
});

describe("stored sizes", () => {
  it("gives phones the 960px copy and cards the same", () => {
    expect(wikimediaSrcSet(cover)).toBe(`${atStoredWidth(cover, 960)} 960w, ${cover} 1920w`);
    expect(wikimediaCardSrc(cover)).toBe(atStoredWidth(cover, 960));
    expect(cardSizedSrc(cover)).toBe(atStoredWidth(cover, 960));
    expect(readCredit(atStoredWidth(cover, 960))).toEqual(credit);
  });

  it("shows an activity's card photo at its 960px copy in the activity sheet", () => {
    const card = withCredit("/api/images/wikimedia/0123456789abcdef0123-500.jpg", credit);
    expect(wikimediaSheetSrc(card)).toBe(atStoredWidth(card, 960));
    expect(wikimediaSheetSrc(cover)).toBe(cover);
    expect(wikimediaSheetSrc("/api/places/photo?name=x&w=600&h=400")).toBe("/api/places/photo?name=x&w=600&h=400");
    expect(wikimediaSheetSrc(undefined)).toBeUndefined();
  });

  it("leaves a gallery thumbnail and other URLs alone", () => {
    const thumb = withCredit("/api/images/wikimedia/0123456789abcdef0123-330.jpg", credit);
    expect(wikimediaCardSrc(thumb)).toBe(thumb);
    expect(wikimediaSrcSet(thumb)).toBeUndefined();
    expect(wikimediaSrcSet("/api/places/photo?name=x&w=1920&h=1200")).toBeUndefined();
  });
});

describe("photos the site no longer shows", () => {
  const withdrawn = withCredit("/api/images/wikimedia/5aaefd053513ea3039ee-1920.jpg", credit);
  const other = "0123456789abcdef0123";

  it("carry no credit, at any of their widths, where a stored row or a saved trip still names one", () => {
    expect(isWithdrawnUrl(withdrawn)).toBe(true);
    expect(readCredit(withdrawn)).toBeNull();
    expect(readCredit(atStoredWidth(withdrawn, 960))).toBeNull();
    expect(isWithdrawnUrl(cover)).toBe(false);
    expect(isWithdrawnUrl("https://images.pexels.com/photos/1/a.jpeg")).toBe(false);
    expect(isWithdrawnUrl(null)).toBe(false);
  });

  it("are served as a licensed local photo where there is one, else as none", () => {
    const standIn = withdrawnStandIn("5aaefd053513ea3039ee", "");
    expect(standIn).toBe("/images/destinations/lisbon.jpg");
    expect(existsSync(join(process.cwd(), "public", standIn ?? "-"))).toBe(true);
    expect(withdrawnStandIn("aa88985714eee8246b9d", "")).toBeNull();
    expect(withdrawnStandIn("3e49b2e2685bdb5d4d35", "")).toBeNull();
    expect(withdrawnStandIn(other, credit.author)).toBeUndefined();
  });

  it("take in every photo by an author named, whatever the case and spacing of the name", () => {
    const authors = new Set([authorKey("Ana Silva")]);
    expect(withdrawnStandIn(other, "ana  SILVA ", authors)).toBeNull();
    expect(withdrawnStandIn(other, "Ana Silveira", authors)).toBeUndefined();
    const byHer = withCredit(`/api/images/wikimedia/${other}-500.jpg`, { ...credit, author: "Ana Silva" });
    expect(isWithdrawnUrl(byHer, authors)).toBe(true);
    expect(isWithdrawnUrl(byHer)).toBe(false);
  });
});
