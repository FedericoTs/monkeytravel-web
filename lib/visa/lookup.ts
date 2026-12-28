/**
 * Visa-requirement lookup.
 *
 * matrix.json is adapted from Wikipedia's "Visa requirements for … citizens"
 * tables (CC BY-SA 4.0), with the rules governments publish themselves
 * (official.json) put over them: scripts/refresh-visa-data.mjs. A pair the
 * tables don't have is left out, and reads as "no data".
 *
 * IMPORTANT — what this is NOT: this is a planning aid, not legal
 * advice. Visa rules change without notice. Every result page MUST link
 * to the official source and tell users to verify before booking.
 */

import matrixData from "./matrix.json";
import type {
  RawVisaCell,
  VisaLookupResult,
  VisaStatus,
} from "./types";

// The JSON ships with ISO-2 codes in UPPERCASE keys (e.g. "US", "GB").
// We normalize inputs to uppercase before lookup.
const matrix = matrixData as Record<string, Record<string, RawVisaCell | number>>;

/**
 * Cast the dataset's free-form `status` string to our typed union.
 * Unknown values default to "visa required" — fail safe, never under-state.
 */
function coerceStatus(raw: string): VisaStatus {
  switch (raw) {
    case "visa free":
    case "visa on arrival":
    case "eta":
    case "e-visa":
    case "visa required":
    case "no admission":
      return raw as VisaStatus;
    default:
      return "visa required";
  }
}

/**
 * Look up the visa requirement for a passport → destination pair.
 *
 * Inputs are ISO-2 codes (case-insensitive). Returns `null` for
 * unknown pairs (data gap), or a typed result for a hit.
 *
 * `same country` is surfaced as a synthetic status when passport
 * equals destination (the raw data stores `-1` for those cells).
 */
export function lookupVisaRequirement(
  passportIso2: string,
  destinationIso2: string
): VisaLookupResult | null {
  const from = passportIso2?.toUpperCase();
  const to = destinationIso2?.toUpperCase();
  if (!from || !to) return null;

  if (from === to) {
    return {
      passport: from,
      destination: to,
      status: "same country",
    };
  }

  const row = matrix[from];
  if (!row) return null;
  const cell = row[to];
  if (cell === undefined || cell === null) return null;

  // The dataset uses `-1` for same-country cells in alternative formats,
  // and the JSON uses object cells with `status` for everything else.
  if (typeof cell === "number") {
    if (cell === -1) {
      return {
        passport: from,
        destination: to,
        status: "same country",
      };
    }
    // Some forks use raw number cells for visa-free days. Map them
    // forward so we stay forward-compatible.
    return {
      passport: from,
      destination: to,
      status: "visa free",
      days: cell,
    };
  }

  return {
    passport: from,
    destination: to,
    status: coerceStatus(cell.status),
    days: typeof cell.days === "number" ? cell.days : undefined,
  };
}

/**
 * All ISO-2 codes known to the dataset. Used to build the dropdown
 * select options for both passport and destination inputs.
 */
export function getKnownIso2Codes(): string[] {
  // Keys are already uppercase in the snapshot; the explicit toUpperCase
  // is defensive in case a future refresh ships lowercase keys.
  return Object.keys(matrix).map((c) => c.toUpperCase()).sort();
}

/** How many passport and destination pairs we have a rule for. */
export function getDatasetSize(): number {
  return Object.values(matrix).reduce(
    (pairs, row) => pairs + Object.values(row).filter((cell) => typeof cell === "object").length,
    0,
  );
}
