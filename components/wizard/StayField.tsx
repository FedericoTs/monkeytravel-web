"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useDebounce } from "@/hooks/useDebounce";
import { STAY_NAME_MAX, cleanStayName } from "@/lib/trips/stay";
import type { TripStay } from "@/types";

interface StayPlace {
  name: string;
  detail: string;
  lat: number;
  lng: number;
}

const SEARCH_SETTLE_MS = 350;
const SEARCH_FROM_LETTERS = 3;

/** The suggestions found, and the destination they were found near. */
type Found = { near: { latitude: number; longitude: number } | null; places: StayPlace[] };
const NOTHING_FOUND: Found = { near: null, places: [] };

async function fetchStayPlaces(
  input: string,
  near: { latitude: number; longitude: number },
  locale: string,
  signal: AbortSignal
): Promise<StayPlace[]> {
  try {
    const res = await fetch("/api/places/stay-search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input, near, locale }),
      signal,
    });
    const json = await res.json().catch(() => null);
    return res.ok && Array.isArray(json?.places) ? (json.places as StayPlace[]) : [];
  } catch {
    return [];
  }
}

/**
 * Step 1's "Where are you staying?", optional and folded to one small link,
 * since step 1 is where most people leave. A hotel, an address or an area:
 * picked from the suggestions near the destination it comes with where it is;
 * typed, it goes to the plan as their words. The plan then starts and ends
 * each day near it.
 */
export default function StayField({
  stay,
  onChange,
  near,
}: {
  stay: TripStay | null;
  onChange: (stay: TripStay | null) => void;
  /** The destination's coordinates; suggestions need them, free text doesn't. */
  near: { latitude: number; longitude: number } | null;
}) {
  const t = useTranslations("trips");
  const locale = useLocale();
  const listId = useId();
  const inputId = useId();
  const [open, setOpen] = useState(Boolean(stay));
  const [text, setText] = useState(stay?.name ?? "");
  const [found, setFound] = useState<Found>(NOTHING_FOUND);
  const [active, setActive] = useState(-1);
  // What this field last handed over: leaving the box with those words changes nothing.
  const emitted = useRef<TripStay | null>(stay);
  // The words being typed, which are what is searched. A stay as it arrived,
  // or the name a pick put in the box, is in the box with nobody asking.
  const [typed, setTyped] = useState("");
  const query = useDebounce(typed, SEARCH_SETTLE_MS);

  // A stay set from outside (a link, a restored draft, Start Over, a new
  // destination) shows in the box, adjusted as the prop changes rather than after.
  const [shown, setShown] = useState(stay);
  if (stay !== shown) {
    setShown(stay);
    setText(stay?.name ?? "");
    setTyped("");
    setFound(NOTHING_FOUND);
    if (stay) setOpen(true);
  }

  const emit = (next: TripStay | null) => {
    emitted.current = next;
    onChange(next);
  };

  // A question: enough letters, typed by someone, with somewhere to search near.
  const asked = query.trim();
  const searching = open && near !== null && asked.length >= SEARCH_FROM_LETTERS;
  // The suggestions on show are the ones found near this destination, while there is a question.
  const places = searching && found.near === near ? found.places : NOTHING_FOUND.places;

  useEffect(() => {
    if (!searching || !near) return;
    const controller = new AbortController();
    void fetchStayPlaces(asked, near, locale, controller.signal).then((places) => {
      if (!controller.signal.aborted) {
        setFound({ near, places });
        setActive(-1);
      }
    });
    return () => controller.abort();
  }, [asked, searching, near, locale]);

  const pick = (place: StayPlace) => {
    setText(place.name);
    setTyped("");
    setFound(NOTHING_FOUND);
    emit({ name: cleanStayName(place.name), coordinates: { lat: place.lat, lng: place.lng } });
  };

  // Typed words become the stay as they are. Words that are already the stay,
  // as a pick leaves them, stay as they were: the pick carries its place.
  const commitTyped = () => {
    const name = cleanStayName(text);
    if (name === (stay?.name ?? "") || name === (emitted.current?.name ?? "")) return;
    emit(name ? { name } : null);
  };

  const clear = () => {
    setText("");
    setTyped("");
    setFound(NOTHING_FOUND);
    emit(null);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-[44px] text-left text-sm font-medium text-[var(--secondary-ink)] underline-offset-2 hover:underline"
      >
        {t("wizard.step1.stay.add")}
      </button>
    );
  }

  const listOpen = places.length > 0;
  return (
    <div className="relative">
      <label htmlFor={inputId} className="block text-sm font-medium text-slate-800">
        {t("wizard.step1.stay.label")} <span className="font-normal text-slate-500">{t("wizard.step1.stay.optional")}</span>
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          value={text}
          maxLength={STAY_NAME_MAX}
          placeholder={t("wizard.step1.stay.placeholder")}
          autoComplete="off"
          onChange={(event) => {
            const words = event.target.value;
            setText(words);
            setTyped(words);
            // Too few letters to be a question: what was found for the longer words goes with them.
            if (words.trim().length < SEARCH_FROM_LETTERS) setFound(NOTHING_FOUND);
          }}
          onBlur={commitTyped}
          onKeyDown={(event) => {
            if (!listOpen) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((i) => (i + 1) % places.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((i) => (i <= 0 ? places.length - 1 : i - 1));
            } else if (event.key === "Enter" && active >= 0) {
              event.preventDefault();
              pick(places[active]);
            } else if (event.key === "Escape") {
              setFound(NOTHING_FOUND);
            }
          }}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-base text-slate-900 focus:border-[var(--secondary-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--secondary-ink)] sm:text-sm"
        />
        {text && (
          <button
            type="button"
            onClick={clear}
            aria-label={t("wizard.step1.stay.clear")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 hover:border-slate-400"
          >
            ×
          </button>
        )}
      </div>
      {listOpen && (
        // In the page's flow on a phone: floating, the list ran under the planner's fixed bottom bar with nothing below
        // it to scroll by. From wider screens up, where no bar covers it, it floats over the page.
        <div className="relative z-20 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg sm:absolute">
          <ul id={listId} role="listbox">
            {places.map((place, i) => (
              <li
                key={`${place.name}-${place.lat}-${place.lng}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // Before the input's blur, so the pick wins over the typed words.
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(place);
                }}
                className={`cursor-pointer px-3 py-2 text-sm ${i === active ? "bg-slate-100" : "hover:bg-slate-50"}`}
              >
                <span className="block font-medium text-slate-900">{place.name}</span>
                {place.detail && <span className="block text-xs text-slate-500">{place.detail}</span>}
              </li>
            ))}
          </ul>
          {/* The suggestions are OpenStreetMap's, whose licence asks for this credit where they show. */}
          <p className="border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500">
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noopener noreferrer"
              // Keeps the box in focus, so the suggestions stay while the credit opens.
              onMouseDown={(event) => event.preventDefault()}
              className="underline underline-offset-2"
            >
              {t("wizard.step1.stay.credit")}
            </a>
          </p>
        </div>
      )}
      <p className="mt-1 text-xs text-slate-500">{t("wizard.step1.stay.hint")}</p>
    </div>
  );
}
