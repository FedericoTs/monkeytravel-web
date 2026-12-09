/**
 * What a Google place photo must carry wherever it is shown: its authors, each with a link to their
 * profile, and the photo's own page on Google Maps. Google's photo policy asks for both; a thumbnail
 * may leave them to the larger view it opens.
 */

export interface PhotoAuthor {
  name: string;
  /** The author's profile on Google Maps. */
  uri?: string;
}

export interface GooglePhotoCredit {
  /** The first author's name, or "Google" when Google names none: the short form of the credit. */
  attribution: string;
  authors: PhotoAuthor[];
  /** The photo on Google Maps. */
  mapsUri?: string;
}

interface GooglePhoto {
  authorAttributions?: { displayName?: string; uri?: string }[];
  googleMapsUri?: string;
}

// The links go into an href: only a web address is kept.
const webAddress = (uri?: string) => (typeof uri === "string" && uri.startsWith("https://") ? uri : undefined);

export function googlePhotoCredit(photo: GooglePhoto): GooglePhotoCredit {
  const authors = (photo.authorAttributions ?? [])
    .map((author) => ({ name: (author.displayName ?? "").trim(), uri: webAddress(author.uri) }))
    .filter((author) => author.name);
  return { attribution: authors[0]?.name ?? "Google", authors, mapsUri: webAddress(photo.googleMapsUri) };
}
