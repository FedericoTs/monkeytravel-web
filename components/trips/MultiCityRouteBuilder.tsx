"use client";

/**
 * Multi-city route builder — the INPUT half of the multi-city wedge (§3.2).
 *
 * Repeatable city + nights rows: add up to `maxCities`, remove down to
 * `minCities`. Fully controlled — owns no state; the parent holds the rows
 * array. Reused by the multi-city preview page and (next) the NewTripWizard
 * multi-city mode, so the look + behaviour stay consistent across both.
 */
import { useId, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { MAX_CITIES, ROUTE_STOP_NIGHTS_MAX } from "@/lib/trips/request-limits";
import DestinationAutocomplete from "@/components/ui/DestinationAutocomplete";

export interface RouteStop {
  city: string;
  nights: number;
  /** The country an offered route puts it in; gone once another city is typed. */
  country?: string;
}

const DEFAULT_MIN = 2;

/**
 * The route's last city when its one night is no night at all. A route's nights are the days planned in each city, so
 * one in the last is the day they go home: the ride there, and little else. Not for a route that ends where it began,
 * which only goes back for the flight.
 */
function onlyTheDayHome(rows: RouteStop[]): string | null {
  const last = rows[rows.length - 1];
  const city = last?.city.trim();
  if (rows.length < 2 || !city || last.nights !== 1) return null;
  return rows[0].city.trim().toLowerCase() === city.toLowerCase() ? null : city;
}

export function MultiCityRouteBuilder({
  rows,
  onChange,
  maxCities = MAX_CITIES,
  minCities = DEFAULT_MIN,
  className = "",
}: {
  rows: RouteStop[];
  onChange: (rows: RouteStop[]) => void;
  maxCities?: number;
  minCities?: number;
  className?: string;
}) {
  const t = useTranslations("trips");
  const hintId = useId();
  const dayHome = onlyTheDayHome(rows);
  function updateRow(i: number, patch: Partial<RouteStop>) {
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }
  function addRow() {
    if (rows.length >= maxCities) return;
    onChange([...rows, { city: "", nights: 2 }]);
  }
  function removeRow(i: number) {
    if (rows.length <= minCities) return;
    onChange(rows.filter((_, idx) => idx !== i));
  }

  return (
    <div className={className}>
      <div className="space-y-3">
        {rows.map((row, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">
              {i + 1}
            </span>
            {/* Places as the destination box finds them: a pick is the place's own name, so day headings and the
                cards between cities carry it, spelled right, not what was typed. */}
            <DestinationAutocomplete
              compact
              value={row.city}
              onChange={(city) => updateRow(i, { city, country: undefined })}
              placeholder={t("wizard.multiCity.cityPlaceholder", { number: i + 1 })}
              ariaLabel={t("wizard.multiCity.cityPlaceholder", { number: i + 1 })}
              className="min-w-0 flex-1"
            />
            <div className="flex flex-none items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={ROUTE_STOP_NIGHTS_MAX}
                value={row.nights}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  updateRow(i, { nights: Number(e.target.value) })
                }
                aria-label={t("wizard.multiCity.nightsAria", { number: i + 1 })}
                aria-describedby={dayHome && i === rows.length - 1 ? hintId : undefined}
                className="w-16 rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <span className="text-sm text-slate-500">{t("wizard.multiCity.nightsLabel")}</span>
            </div>
            {rows.length > minCities && (
              <button
                type="button"
                onClick={() => removeRow(i)}
                aria-label={t("wizard.multiCity.removeCityAria", { number: i + 1 })}
                className="flex-none rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>

      {dayHome && (
        <p id={hintId} className="mt-3 text-sm text-slate-600">
          {t("wizard.multiCity.lastCityDayHome", { city: dayHome })}
        </p>
      )}

      {rows.length < maxCities && (
        <button
          type="button"
          onClick={addRow}
          className="mt-3 text-sm font-medium text-slate-700 hover:text-slate-900"
        >
          {t("wizard.multiCity.addCity")}
        </button>
      )}
    </div>
  );
}
