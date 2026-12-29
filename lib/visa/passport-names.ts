import type { PassportCode } from "@/lib/visa/passport-pages";

/**
 * What people call each passport, in the site's languages: "an Italian passport", "un passaporto italiano". A country's
 * name can't be put in its place: "a Italy passport".
 */
const ADJECTIVES: Record<PassportCode, { en: string; es: string; it: string; pt: string }> = {
  US: { en: "US", es: "estadounidense", it: "statunitense", pt: "americano" },
  IN: { en: "Indian", es: "indio", it: "indiano", pt: "indiano" },
  NL: { en: "Dutch", es: "neerlandés", it: "olandese", pt: "holandês" },
  IT: { en: "Italian", es: "italiano", it: "italiano", pt: "italiano" },
  GB: { en: "British", es: "británico", it: "britannico", pt: "britânico" },
  ES: { en: "Spanish", es: "español", it: "spagnolo", pt: "espanhol" },
  DE: { en: "German", es: "alemán", it: "tedesco", pt: "alemão" },
  CA: { en: "Canadian", es: "canadiense", it: "canadese", pt: "canadense" },
  BR: { en: "Brazilian", es: "brasileño", it: "brasiliano", pt: "brasileiro" },
  AU: { en: "Australian", es: "australiano", it: "australiano", pt: "australiano" },
  MX: { en: "Mexican", es: "mexicano", it: "messicano", pt: "mexicano" },
  JP: { en: "Japanese", es: "japonés", it: "giapponese", pt: "japonês" },
  SG: { en: "Singapore", es: "de Singapur", it: "di Singapore", pt: "de Singapura" },
  KR: { en: "South Korean", es: "surcoreano", it: "sudcoreano", pt: "sul-coreano" },
  PH: { en: "Philippine", es: "filipino", it: "filippino", pt: "filipino" },
  FR: { en: "French", es: "francés", it: "francese", pt: "francês" },
  MY: { en: "Malaysian", es: "malasio", it: "malese", pt: "malaio" },
  AE: { en: "UAE", es: "emiratí", it: "emiratino", pt: "dos Emirados Árabes Unidos" },
  ID: { en: "Indonesian", es: "indonesio", it: "indonesiano", pt: "indonésio" },
  PK: { en: "Pakistani", es: "pakistaní", it: "pakistano", pt: "paquistanês" },
};

/** The passport as a phrase that fits in a sentence, in the page's language (English for any other). */
export function passportPhrase(code: PassportCode, locale: string): string {
  const names = ADJECTIVES[code];
  if (locale === "es") return `un pasaporte ${names.es}`;
  if (locale === "it") return `un passaporto ${names.it}`;
  if (locale === "pt") return `um passaporte ${names.pt}`;
  // "a US passport" and "a UAE passport": a U read as "you".
  return `${/^[AEIO]/.test(names.en) ? "an" : "a"} ${names.en} passport`;
}
