"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { captureTripIntentSelected, type TripIntent } from "@/lib/posthog/events";
import { addIsoDays, isValidIsoDate, tripSpanDays } from "@/lib/dates/iso-date";
import { MAX_TRIP_DAYS_MULTI } from "@/lib/trips/request-limits";
import { CHILD_AGE_BANDS, childAgeBands, occasionsFor, type ChildAgeBand, type Occasion } from "@/lib/wizard/answers";

/** The trip's days, as dates, when both ends are known and there are two or more. */
function tripDays(startDate: string, endDate: string): string[] {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) return [];
  const span = tripSpanDays(startDate, endDate);
  if (span < 2 || span > MAX_TRIP_DAYS_MULTI) return [];
  return Array.from({ length: span }, (_, i) => addIsoDays(startDate, i) ?? startDate);
}

/**
 * Step 1's optional answers, below the destination and dates: backpacker
 * mode, shown only while it is on so it can be switched off, who's coming,
 * for a family the children's ages, and a special trip (a couple's honeymoon,
 * anniversary or birthday; a birthday for anyone else) with its day.
 */
export default function TripOptions({
  travelStyle,
  setTravelStyle,
  tripIntent,
  setTripIntent,
  childrenAges,
  setChildrenAges,
  occasion,
  setOccasion,
  occasionDate,
  setOccasionDate,
  startDate,
  endDate,
}: {
  travelStyle: "classic" | "backpacker";
  setTravelStyle: (style: "classic" | "backpacker") => void;
  tripIntent: TripIntent;
  setTripIntent: (intent: TripIntent) => void;
  childrenAges: ChildAgeBand[];
  setChildrenAges: (ages: ChildAgeBand[]) => void;
  occasion: Occasion | null;
  setOccasion: (occasion: Occasion | null) => void;
  occasionDate: string | null;
  setOccasionDate: (date: string | null) => void;
  startDate: string;
  endDate: string;
}) {
  const t = useTranslations("trips");
  const locale = useLocale();
  const agesLabelId = useId();
  const occasionLabelId = useId();
  const occasionDayId = useId();
  const offered = occasionsFor(tripIntent);
  // One picked for another answer to who's coming stays, unshown, and goes with no plan (tripOccasion).
  const shown = occasion && offered.includes(occasion) ? occasion : null;
  const days = shown && shown !== "honeymoon" ? tripDays(startDate, endDate) : [];
  const dayName = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <>
    {/* Backpacker Mode toggle, shown only while the mode is already
        active: few sessions use it, and on the highest-abandon screen
        it would be the biggest block. The mode arrives with a restored
        draft or session-tray snapshot; here it can be switched off. */}
    {travelStyle === "backpacker" && (
    <div className="order-last">
      <button
        type="button"
        onClick={() => setTravelStyle("classic")}
        aria-pressed
        className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border-2 border-emerald-500 bg-emerald-50 text-emerald-800 text-sm font-medium transition-all"
      >
        <span className="flex items-center gap-2">
          <span className="text-lg" aria-hidden>🎒</span>
          <span>{t("wizard.step1.backpackerModeOn")}</span>
        </span>
        <span className="text-xs opacity-80">{t("wizard.step1.backpackerModeSummary")}</span>
      </button>
      <p className="text-xs text-emerald-700 mt-2 pl-1">
        {t("wizard.step1.backpackerModeNote")}
      </p>
    </div>
    )}

    {/* Who's coming? — one person, a couple, a family or friends, which
        shapes the plan's places. Friends also shows the invite hint below;
        friends and a family put the anonymous share button in crew mode.
        Two by two, so the four fit a phone's width. Option labels come
        from messages so every locale gets localized copy. */}
    <div className="order-last">
      <div className="text-sm font-medium text-slate-700 mb-2">
        {t("wizard.step1.whosComing")}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            { value: "solo", labelKey: "wizard.step1.justMe", emoji: "👤" },
            { value: "couple", labelKey: "wizard.step1.couple", emoji: "💑" },
            { value: "family", labelKey: "wizard.step1.family", emoji: "👨‍👩‍👧" },
            { value: "group", labelKey: "wizard.step1.withFriends", emoji: "👥" },
          ] as const
        ).map((opt) => {
          const isSelected = tripIntent === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                const changed =
                  tripIntent !== "unspecified" &&
                  tripIntent !== opt.value;
                setTripIntent(opt.value);
                captureTripIntentSelected({
                  intent: opt.value,
                  changed,
                });
              }}
              // Selected state: /10 fill + primary-colored text, a
              // clear "this is picked" affordance (a /5 fill is
              // barely visible).
              className={`relative flex items-center justify-center gap-2 px-4 py-3 rounded-xl border-2 text-sm font-medium transition-all ${
                isSelected
                  ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
              }`}
              aria-pressed={isSelected}
            >
              {/* The emoji is dimmed (opacity-70) when unselected. */}
              <span
                className={`text-lg ${isSelected ? "" : "opacity-70"}`}
                aria-hidden
              >
                {opt.emoji}
              </span>
              <span>{t(opt.labelKey)}</span>
            </button>
          );
        })}
      </div>
      {tripIntent === "group" && (
        <p className="text-xs text-slate-500 mt-2">
          {/* Say what happens next, never "coming soon":
              invite-after-generation already works. */}
          {t("wizard.step1.withFriendsHint")}
        </p>
      )}
      {/* A family's children's ages, several at once: the plan fits its
          days to them (naps and early dinners, playgrounds, teen outings).
          Kept youngest first whatever order they're tapped in. */}
      {tripIntent === "family" && (
        <div role="group" aria-labelledby={agesLabelId} className="mt-3">
          <div id={agesLabelId} className="text-sm font-medium text-slate-700 mb-2">
            {t("wizard.step1.ages.label")} <span className="font-normal text-slate-500">{t("wizard.step1.ages.optional")}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {CHILD_AGE_BANDS.map((band) => {
              const picked = childrenAges.includes(band);
              return (
                <button
                  key={band}
                  type="button"
                  aria-pressed={picked}
                  onClick={() =>
                    setChildrenAges(picked ? childrenAges.filter((b) => b !== band) : childAgeBands([...childrenAges, band]))
                  }
                  className={`min-h-[44px] px-4 py-2 rounded-xl border-2 text-sm font-medium transition-all ${
                    picked
                      ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  {t(`wizard.step1.ages.${band}`)}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-500 mt-2">{t("wizard.step1.ages.hint")}</p>
        </div>
      )}
      {/* A special trip, once who's coming is answered: the plan keeps an
          evening for it (a sunset at a view, a dinner booked ahead), on the
          day picked or one it chooses. Tapping the picked one again clears it. */}
      {offered.length > 0 && (
        <div role="group" aria-labelledby={occasionLabelId} className="mt-3">
          <div id={occasionLabelId} className="text-sm font-medium text-slate-700 mb-2">
            {t("wizard.step1.occasion.label")} <span className="font-normal text-slate-500">{t("wizard.step1.occasion.optional")}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {offered.map((kind) => {
              const picked = shown === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => {
                    setOccasion(picked ? null : kind);
                    setOccasionDate(null);
                  }}
                  className={`min-h-[44px] px-4 py-2 rounded-xl border-2 text-sm font-medium transition-all ${
                    picked
                      ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  {t(`wizard.step1.occasion.${kind}`)}
                </button>
              );
            })}
          </div>
          {days.length > 0 && (
            <div className="mt-3">
              <label htmlFor={occasionDayId} className="block text-sm text-slate-700 mb-1">
                {t("wizard.step1.occasion.day")}
              </label>
              <select
                id={occasionDayId}
                value={occasionDate ?? ""}
                onChange={(e) => setOccasionDate(e.target.value || null)}
                className="min-h-[44px] w-full sm:w-auto rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-sm text-[var(--foreground)]"
              >
                <option value="">{t("wizard.step1.occasion.anyDay")}</option>
                {days.map((day, i) => (
                  <option key={day} value={day}>
                    {t("wizard.step1.occasion.dayOption", { n: i + 1, date: dayName.format(new Date(`${day}T00:00:00Z`)) })}
                  </option>
                ))}
              </select>
            </div>
          )}
          {shown && <p className="text-xs text-slate-500 mt-2">{t(`wizard.step1.occasion.hint.${shown}`)}</p>}
        </div>
      )}
    </div>
    </>
  );
}
