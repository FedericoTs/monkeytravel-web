import { foldText } from "@/lib/ai/destination-key";

/**
 * The United States' states, and its capital's district, by the two-letter code the city table gives them (its
 * admin1, from GeoNames). The country has many towns of one name, Jackson in eight states: the state tells them apart.
 */
export const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

/** The states' names, longest first: "west virginia" is read before "virginia". */
const STATE_NAMES = Object.entries(US_STATES)
  .map(([code, name]) => [name.toLowerCase(), code] as const)
  .sort(([a], [b]) => b.length - a.length);

/** The country written after the state: "Jackson, Wyoming, United States", "jackson wy usa", "Portland, ME, U.S.A.". */
const COUNTRY_LAST = /[\s,]+(?:united states(?: of america)?|u\.?s\.?a|u\.?s)$/;

/** A state's code ending the text, after a space or a comma: "wy", "WY", "Wy.", "D.C.". */
const CODE_LAST = /[\s,]([a-z])\.?([a-z])$/;

/** The fewest letters a town is read from: "la wy" is "la" being typed, not a town. */
const TOWN_MIN_LENGTH = 3;

/**
 * The town and its state's code when a state ends the text ("jackson wy", "Portland, ME", "portland maine",
 * "Jackson, Wyoming, United States"), or null: no state at the end, or no town before it. The town comes lowercased,
 * as written otherwise.
 */
export function townAndState(text: string): { town: string; state: string } | null {
  const trimEnd = (s: string) => s.replace(/[\s,.]+$/, "");
  const rest = trimEnd(trimEnd(foldText(text)).replace(COUNTRY_LAST, ""));
  let town: string | null = null;
  let state: string | null = null;
  // The whole text a state's name is no town and that state: "west virginia" isn't the town West in Virginia.
  const named = STATE_NAMES.find(([name]) => rest === name || (rest.endsWith(name) && /[\s,]$/.test(rest.slice(0, -name.length))));
  if (named) {
    town = rest.slice(0, -named[0].length);
    state = named[1];
  } else {
    const code = rest.match(CODE_LAST);
    const asCode = code ? `${code[1]}${code[2]}`.toUpperCase() : "";
    if (code && US_STATES[asCode]) {
      town = rest.slice(0, code.index);
      state = asCode;
    }
  }
  town = town?.replace(/[\s,]+$/, "") ?? null;
  return town && state && town.length >= TOWN_MIN_LENGTH ? { town, state } : null;
}
