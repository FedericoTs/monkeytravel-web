"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useDebounce } from "@/hooks/useDebounce";

/** The pin field's words, in the page's language. */
export interface HostPinLabels {
  optional: string;
  pinLabel: string;
  pinHint: string;
  pinPlaceholder: string;
  /** With {place}. */
  pinned: string;
  removePin: string;
  pinNone: string;
  pinCredit: string;
}

export type HostPin = { lat: number; lng: number; label: string };
type Place = { name: string; detail: string; lat: number; lng: number };
type Near = { latitude: number; longitude: number };

const SEARCH_SETTLE_MS = 350;
const SEARCH_FROM_LETTERS = 3;

const pageLocale = () => document.documentElement.lang || "en";

async function ask(path: string, body: object, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    return await res.json();
  } catch {
    return null;
  }
}

/** Where the host's city is, from the planner's own destination search; null when it isn't found. */
async function cityNear(city: string, signal: AbortSignal): Promise<Near | null> {
  const json = await ask("/api/destinations/search", { input: city.split(",")[0].trim(), limit: 1, locale: pageLocale() }, signal);
  const at = Array.isArray(json?.predictions) ? (json.predictions[0] as { coordinates?: Near } | undefined)?.coordinates : undefined;
  return at ? { latitude: at.latitude, longitude: at.longitude } : null;
}

/** Places near the city for what the host typed, from the planner's own stay search (OpenStreetMap's Photon). */
async function placesNear(input: string, near: Near, signal: AbortSignal): Promise<Place[]> {
  const json = await ask("/api/places/stay-search", { input, near, locale: pageLocale() }, signal);
  return Array.isArray(json?.places) ? (json.places as Place[]) : [];
}

/**
 * "Your place on the map": optional. The host types their place's name or street, picks it from the places
 * found near their city, and the link carries where it is, so the planner knows exactly where the guests sleep.
 */
export default function HostPinField({
  city,
  pin,
  onPin,
  labels,
}: {
  city: string;
  pin: HostPin | null;
  /** The place picked (or null when taken away), with where it was in the list and how long the list was. */
  onPin: (pin: HostPin | null, rank?: number, results?: number) => void;
  labels: HostPinLabels;
}) {
  const id = useId();
  const [text, setText] = useState("");
  // The latest places found, with the city they were found near.
  const [answer, setAnswer] = useState<{ city: string; places: Place[] } | null>(null);
  const words = useDebounce(text, SEARCH_SETTLE_MS).trim();
  // Where the city is, asked once per city rather than at every pause in the typing.
  const cityAt = useRef<{ city: string; near: Near } | null>(null);
  // What shows is the latest answer while the words are a question (it stays until the next one arrives, as the
  // planner's stay box does): none for a few letters, none found near another city.
  const found = words.length >= SEARCH_FROM_LETTERS && answer?.city === city ? answer.places : null;

  useEffect(() => {
    if (words.length < SEARCH_FROM_LETTERS) return;
    const asking = new AbortController();
    void (async () => {
      const known = cityAt.current?.city === city ? cityAt.current.near : null;
      const near = known ?? (await cityNear(city, asking.signal));
      if (near && !known) cityAt.current = { city, near };
      const places = near ? await placesNear(words, near, asking.signal) : [];
      // An answer to words the host has since changed would replace the answer to the new ones.
      if (!asking.signal.aborted) setAnswer({ city, places });
    })();
    return () => asking.abort();
  }, [words, city]);

  if (pin) {
    return (
      <div>
        <p className="mb-1.5 block text-sm font-medium text-slate-800">{labels.pinLabel}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm text-slate-800">
          <span>{labels.pinned.replace("{place}", () => pin.label)}</span>
          <button type="button" onClick={() => onPin(null)} className="min-h-[44px] text-sm font-medium text-slate-900 underline underline-offset-2">
            {labels.removePin}
          </button>
        </p>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={`${id}-pin`} className="mb-1.5 block text-sm font-medium text-slate-800">
        {labels.pinLabel} <span className="font-normal text-slate-600">{labels.optional}</span>
      </label>
      <input
        id={`${id}-pin`}
        type="text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={labels.pinPlaceholder}
        autoComplete="off"
        aria-describedby={`${id}-pin-hint`}
        className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
      />
      <p id={`${id}-pin-hint`} className="mt-1.5 text-sm text-slate-600">
        {labels.pinHint}
      </p>
      {found && found.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {found.map((place, i) => (
            <li key={`${place.lat},${place.lng},${place.name}`}>
              <button
                type="button"
                onClick={() => {
                  onPin({ lat: place.lat, lng: place.lng, label: place.detail ? `${place.name}, ${place.detail}` : place.name }, i + 1, found.length);
                  setText("");
                  // Gone with the words, so taking the pin away shows an empty box, not this list again.
                  setAnswer(null);
                }}
                className="block min-h-[44px] w-full px-4 py-2 text-left text-sm text-slate-900 hover:bg-slate-50"
              >
                <span className="font-medium">{place.name}</span>
                {place.detail && <span className="text-slate-600">, {place.detail}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found && found.length === 0 && <p className="mt-2 text-sm text-slate-600">{labels.pinNone}</p>}
      {found && (
        <p className="mt-1 text-xs text-slate-600">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            {labels.pinCredit}
          </a>
        </p>
      )}
    </div>
  );
}
