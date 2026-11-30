"use client";

/**
 * Premium DateRangePicker Component
 *
 * A beautiful, travel-themed date range selector with:
 * - A SINGLE combined trigger for the whole range (not separate check-in /
 *   check-out inputs) — fewer taps, less visual weight on the highest-abandon
 *   wizard step.
 * - One-tap trip-length presets (Weekend / 5 days / 1 week / 10 days / 2 weeks)
 *   that fill a full valid range in a single click.
 * - Custom calendar UI with month + year navigation for exact dates.
 * - Validation to prevent start date > end date and to cap at maxDays.
 * - Mobile-optimized touch interactions.
 */

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useChanged } from "@/hooks/useChanged";
import { useLocale, useTranslations } from "next-intl";
import { daysBetweenLocal, toLocalISODate } from "@/lib/utils/date-local";

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  maxDays?: number;
  /**
   * One place's limit when the days may run past it (a country a route can
   * take): the line under the days names it, not maxDays. Defaults to maxDays.
   */
  placeMaxDays?: number;
  /**
   * The longest trip through several cities, where the planner offers one:
   * the line under the days names it beside one place's limit when it is longer.
   */
  routeMaxDays?: number;
  minDate?: string;
  className?: string;
  /**
   * Lets a parent move focus to the range trigger — the wizard's one-tap
   * start unmounts the chip that was focused, and a keyboard or screen-reader
   * user must land on the field the tap just filled, not on <body>.
   */
  triggerRef?: { current: HTMLButtonElement | null };
}

// Helper functions
// Local calendar days: toISOString() would give UTC's, a day off for many users.
const formatDate = toLocalISODate;

const parseDate = (dateStr: string): Date | null => {
  if (!dateStr) return null;
  const date = new Date(dateStr + "T00:00:00");
  return isNaN(date.getTime()) ? null : date;
};

const getDaysInMonth = (year: number, month: number): number => {
  return new Date(year, month + 1, 0).getDate();
};

const getFirstDayOfMonth = (year: number, month: number): number => {
  return new Date(year, month, 1).getDay();
};

// 44px targets for the calendar's arrows.
const NAV_BUTTON =
  "w-11 h-11 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent";

/**
 * Display-formatter for the range label on the trigger.
 *
 * The locale comes from the active next-intl locale, and the empty
 * placeholder is passed in by the caller (already localized via t()).
 */
const formatDisplayDate = (
  dateStr: string,
  locale: string,
  emptyPlaceholder: string
): string => {
  if (!dateStr) return emptyPlaceholder;
  const date = parseDate(dateStr);
  if (!date) return emptyPlaceholder;
  try {
    return date.toLocaleDateString(locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  } catch {
    // Unrecognized BCP-47 tag — fall through to en-US.
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }
};

const calculateTripDuration = (start: string, end: string): number => {
  if (!start || !end) return 0;
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  if (!startDate || !endDate) return 0;
  return daysBetweenLocal(startDate, endDate) + 1;
};

/**
 * Build localized month + weekday arrays for the calendar grid via Intl.
 * Memoized at the component level (via useMemo) so we don't allocate on
 * every render. Falls back to English on any Intl explosion.
 */
function buildCalendarLabels(locale: string): {
  months: string[];
  weekdays: string[];
} {
  try {
    const monthFormatter = new Intl.DateTimeFormat(locale, { month: "long" });
    const months = Array.from({ length: 12 }, (_, i) =>
      monthFormatter.format(new Date(2024, i, 15))
    );
    // Weekdays in narrow form (Su/Mo/Tu/We/...) — start from Sunday to
    // match the grid layout below.
    const weekdayFormatter = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
    // 2024-01-07 is a Sunday — use it as the seed for day-of-week iteration.
    const sunday = new Date(2024, 0, 7);
    const weekdays = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(sunday);
      d.setDate(sunday.getDate() + i);
      return weekdayFormatter.format(d);
    });
    return { months, weekdays };
  } catch {
    return {
      months: [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
      ],
      weekdays: ["S", "M", "T", "W", "T", "F", "S"],
    };
  }
}

export default function DateRangePicker({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  maxDays = 14,
  placeMaxDays = maxDays,
  routeMaxDays,
  minDate,
  className = "",
  triggerRef,
}: DateRangePickerProps) {
  // Labels, placeholder, caption, month and weekday headings and the
  // day/night plurals all follow the page's locale.
  const locale = useLocale();
  const t = useTranslations("trips.wizard.datePicker");
  const { months: MONTHS, weekdays: WEEKDAYS } = useMemo(
    () => buildCalendarLabels(locale),
    [locale]
  );
  const emptyDateLabel = t("selectDate");

  const [isOpen, setIsOpen] = useState(false);
  // Open the calendar ABOVE the field when there is no room below it. On
  // desktop the cookie banner sits fixed at the bottom edge and the ~400px
  // dropdown opened straight under it; on short laptops it was unusable.
  const [openAbove, setOpenAbove] = useState(false);
  const [selectingStart, setSelectingStart] = useState(true);
  // The month grid: one tap to any month, instead of arrowing through them.
  const [pickingMonth, setPickingMonth] = useState(false);
  const [viewDate, setViewDate] = useState(() => {
    const start = parseDate(startDate);
    return start || new Date();
  });
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Update view when start date changes externally
  const startDateChanged = useChanged(startDate);
  if (startDateChanged) {
    const start = parseDate(startDate);
    if (start) {
      setViewDate(start);
    }
  }

  const minDateObj = minDate ? parseDate(minDate) : new Date();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const handleDateClick = useCallback((date: Date) => {
    const dateStr = formatDate(date);
    const startDateObj = parseDate(startDate);
    const endDateObj = parseDate(endDate);

    if (selectingStart) {
      // Setting start date
      onStartDateChange(dateStr);

      // If new start is after current end, clear end date
      if (endDateObj && date > endDateObj) {
        onEndDateChange("");
      }

      setSelectingStart(false);
    } else {
      // Setting end date
      if (startDateObj && date <= startDateObj) {
        // If selected date is on/before start, make it the new start.
        // Same-day is included on purpose: the server rejects end <= start
        // ("End date must be after start date" in lib/gemini.ts), so letting
        // the calendar produce a 0-night range only sets up a generate-time
        // kickback (Wave-1 replay finding). Re-anchor instead of erroring.
        onStartDateChange(dateStr);
        onEndDateChange("");
      } else {
        // Check max days constraint
        if (startDateObj) {
          const daysDiff = daysBetweenLocal(startDateObj, date) + 1;
          if (daysDiff > maxDays) {
            // Adjust to max days
            const maxEndDate = new Date(startDateObj);
            maxEndDate.setDate(maxEndDate.getDate() + maxDays - 1);
            onEndDateChange(formatDate(maxEndDate));
          } else {
            onEndDateChange(dateStr);
          }
        } else {
          onEndDateChange(dateStr);
        }
        setSelectingStart(true);
        setIsOpen(false);
      }
    }
  }, [selectingStart, startDate, endDate, maxDays, onStartDateChange, onEndDateChange]);

  const isDateDisabled = (date: Date): boolean => {
    if (minDateObj && date < minDateObj) return true;
    // While picking the END date, grey out days beyond the max-length window
    // so the range can't SILENTLY snap back to start+maxDays — a confusing
    // value-rewrite on the primary date interaction right before Continue.
    // Funnel audit Rank 12 / wizard-maxdays-silent-snap.
    if (!selectingStart) {
      const start = parseDate(startDate);
      if (start) {
        const maxEnd = new Date(start);
        maxEnd.setDate(maxEnd.getDate() + maxDays - 1);
        if (date > maxEnd) return true;
      }
    }
    return false;
  };

  const isDateInRange = (date: Date): boolean => {
    const start = parseDate(startDate);
    const end = parseDate(endDate);
    if (!start || !end) return false;
    return date >= start && date <= end;
  };

  const isDateStart = (date: Date): boolean => {
    const start = parseDate(startDate);
    return start ? formatDate(date) === formatDate(start) : false;
  };

  const isDateEnd = (date: Date): boolean => {
    const end = parseDate(endDate);
    return end ? formatDate(date) === formatDate(end) : false;
  };

  const isMonthBeforeMin = (year: number, month: number): boolean =>
    !!minDateObj &&
    (year < minDateObj.getFullYear() ||
      (year === minDateObj.getFullYear() && month < minDateObj.getMonth()));

  const navigateMonth = (direction: -1 | 1) => {
    setViewDate((prev) => {
      const newDate = new Date(prev);
      newDate.setMonth(newDate.getMonth() + direction);
      return newDate;
    });
  };

  // Year jump — session replays showed users click-click-clicking
  // month-by-month to reach far-future dates (e.g. March 2027). One tap per
  // year instead of twelve.
  const navigateYear = (direction: -1 | 1) => {
    setViewDate((prev) => {
      const newDate = new Date(prev);
      newDate.setFullYear(newDate.getFullYear() + direction);
      return newDate;
    });
  };

  const renderCalendar = () => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const daysInMonth = getDaysInMonth(year, month);
    const firstDay = getFirstDayOfMonth(year, month);
    const days: (Date | null)[] = [];

    // Add empty cells for days before the first day of the month
    for (let i = 0; i < firstDay; i++) {
      days.push(null);
    }

    // Add all days of the month
    for (let i = 1; i <= daysInMonth; i++) {
      days.push(new Date(year, month, i));
    }

    return (
      <div className="grid grid-cols-7 gap-1">
        {/* Weekday headers. Keyed by position, not label — narrow weekday
            letters repeat (EN: S/T twice, IT: M twice), and duplicate keys
            spammed a React error on every calendar open. */}
        {WEEKDAYS.map((day, i) => (
          <div
            key={`wd-${i}`}
            className="h-8 flex items-center justify-center text-xs font-medium text-slate-500"
          >
            {day}
          </div>
        ))}

        {/* Calendar days */}
        {days.map((date, idx) => {
          if (!date) {
            return <div key={`empty-${idx}`} className="h-10" />;
          }

          const disabled = isDateDisabled(date);
          const inRange = isDateInRange(date);
          const isStart = isDateStart(date);
          const isEnd = isDateEnd(date);
          const isToday = formatDate(date) === formatDate(today);

          return (
            <button
              key={formatDate(date)}
              onClick={() => !disabled && handleDateClick(date)}
              disabled={disabled}
              className={`
                h-10 w-full rounded-lg text-sm font-medium
                transition-all duration-200 relative
                ${disabled
                  ? "text-slate-300 cursor-not-allowed"
                  : "hover:bg-[var(--primary)]/10 cursor-pointer"
                }
                ${isStart || isEnd
                  ? "bg-[var(--primary)] text-white hover:bg-[var(--primary)]/90 shadow-md"
                  : ""
                }
                ${inRange && !isStart && !isEnd
                  ? "bg-[var(--primary)]/10 text-[var(--foreground)]"
                  : ""
                }
                ${!inRange && !isStart && !isEnd && !disabled
                  ? "text-slate-700"
                  : ""
                }
                ${isToday && !isStart && !isEnd
                  ? "ring-2 ring-[var(--primary)]/30 ring-offset-1"
                  : ""
                }
              `}
            >
              {date.getDate()}
              {isStart && (
                <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 text-[8px] opacity-80">
                  {t("startShort")}
                </span>
              )}
              {isEnd && !isStart && (
                <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 text-[8px] opacity-80">
                  {t("endShort")}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const tripDuration = calculateTripDuration(startDate, endDate);
  const hasRange = Boolean(startDate && endDate);

  // One-tap trip-length presets. A single tap sets a full valid range — the
  // fewest-clicks path (vs open → tap start → tap end). When the user hasn't
  // chosen a start yet we anchor ~3 weeks out, the same sensible default the
  // wizard's "I'm flexible" hatch uses (handleFlexibleDates), so the two paths
  // agree. Filtered to the maxDays cap.
  const durationPresets = [
    { days: 3, label: t("presetWeekend"), weekend: true },
    { days: 5, label: t("presetDaysValue", { days: 5 }) },
    { days: 7, label: t("presetWeek") },
    { days: 10, label: t("presetDaysValue", { days: 10 }) },
    { days: 14, label: t("presetTwoWeeks") },
  ].filter((p) => p.days <= maxDays);

  const applyDuration = (nDays: number, weekend = false) => {
    const clamped = Math.min(nDays, maxDays);
    // Anchor: keep the user's chosen start if any, else default to ~3 weeks out.
    const anchor =
      parseDate(startDate) ||
      (() => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() + 21);
        return d;
      })();
    if (weekend) {
      // Friday to Sunday: the weekend the anchor is in, or the next one from a
      // weekday, and never one that starts before the earliest date.
      const day = anchor.getDay();
      anchor.setDate(anchor.getDate() + (day === 6 ? -1 : day === 0 ? -2 : 5 - day));
      const earliest = parseDate(minDate ?? "");
      if (earliest && anchor < earliest) anchor.setDate(anchor.getDate() + 7);
    }
    const end = new Date(anchor);
    end.setDate(end.getDate() + clamped - 1);
    onStartDateChange(formatDate(anchor));
    onEndDateChange(formatDate(end));
    setSelectingStart(true);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {/* Single combined date trigger — one field for the whole range instead
          of separate Check-in / Check-out buttons. Fewer taps and less visual
          weight on the step where most abandons happen. */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          const rect = containerRef.current?.getBoundingClientRect();
          if (rect) setOpenAbove(window.innerHeight - rect.bottom < 420 && rect.top > 420);
          setIsOpen((o) => !o);
          setPickingMonth(false);
          if (!startDate) setSelectingStart(true);
        }}
        // A11y: SR reads the full current range (or the empty prompt).
        aria-label={`${t("checkInLabel")} / ${t("checkOutLabel")}: ${
          hasRange
            ? `${formatDisplayDate(startDate, locale, emptyDateLabel)} – ${formatDisplayDate(endDate, locale, emptyDateLabel)}`
            : t("addDates")
        }`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={`
          w-full group relative flex items-center gap-3 p-4 rounded-2xl border-2 text-left
          transition-all duration-300 bg-white
          ${isOpen
            ? "border-[var(--primary)] shadow-lg shadow-[var(--primary)]/10"
            : "border-slate-200 hover:border-[var(--primary)]/50"
          }
        `}
      >
        <div className={`
          w-12 h-12 rounded-xl flex items-center justify-center shrink-0
          transition-all duration-300
          ${hasRange
            ? "bg-gradient-to-br from-[var(--primary)] to-[var(--primary)]/80 text-white shadow-md"
            : "bg-slate-100 text-slate-500"
          }
        `}>
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
        <div className="flex-1 min-w-0">
          <div className={`font-semibold truncate ${hasRange ? "text-slate-900" : "text-slate-500"}`}>
            {hasRange
              ? `${formatDisplayDate(startDate, locale, emptyDateLabel)} – ${formatDisplayDate(endDate, locale, emptyDateLabel)}`
              : t("addDates")}
          </div>
        </div>
        {hasRange ? (
          <span className="shrink-0 inline-flex items-center px-2.5 py-1 rounded-full bg-[var(--accent)]/20 text-xs font-semibold text-amber-700">
            {t("dayCount", { count: tripDuration })}
          </span>
        ) : (
          <svg className="w-5 h-5 shrink-0 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>

      {/* One-tap trip-length presets — a single tap fills a full valid range. */}
      {durationPresets.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {durationPresets.map((preset) => {
            const active = hasRange && tripDuration === Math.min(preset.days, maxDays);
            return (
              <button
                key={preset.days}
                type="button"
                onClick={() => applyDuration(preset.days, preset.weekend)}
                aria-pressed={active}
                className={`
                  px-3.5 py-1.5 rounded-full text-xs font-medium min-h-[36px] pointer-coarse:min-h-[44px]
                  border transition-all duration-200
                  ${active
                    ? "border-[var(--primary)] bg-[var(--primary)] text-white shadow-sm"
                    : "border-slate-200 text-slate-600 hover:border-[var(--primary)]/50 hover:text-[var(--primary-ink)]"
                  }
                `}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Nudge toward the one-tap path while keeping exact dates discoverable. */}
      {!hasRange && (
        <p className="mt-2 text-xs text-slate-500">
          {t("quickHint")}
        </p>
      )}

      {/* Calendar Dropdown */}
      {isOpen && (
        <div
          className={`absolute left-0 right-0 sm:left-auto sm:right-auto sm:w-[340px] ${
            openAbove ? "bottom-full mb-3" : "mt-3"
          } p-4 bg-white rounded-2xl shadow-2xl border border-slate-200 z-50 animate-fade-in-up`}
        >
          {/* Header — ‹ month, the caption that opens the month grid, month › .
              One arrow per side at 44px: month and year arrows side by side
              were tapped for each other on phones. */}
          {pickingMonth ? (
            <>
              <div className="flex items-center justify-between mb-4">
                <button
                  type="button"
                  onClick={() => navigateYear(-1)}
                  disabled={!!minDateObj && viewDate.getFullYear() <= minDateObj.getFullYear()}
                  aria-label={t("previousYear")}
                  className={NAV_BUTTON}
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <div className="font-semibold text-slate-900 tabular-nums">{viewDate.getFullYear()}</div>
                <button type="button" onClick={() => navigateYear(1)} aria-label={t("nextYear")} className={NAV_BUTTON}>
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {MONTHS.map((name, month) => {
                  const year = viewDate.getFullYear();
                  const current = month === viewDate.getMonth();
                  return (
                    <button
                      key={name}
                      type="button"
                      disabled={isMonthBeforeMin(year, month)}
                      aria-pressed={current}
                      onClick={() => {
                        setViewDate(new Date(year, month, 1));
                        setPickingMonth(false);
                      }}
                      className={`h-11 rounded-xl text-sm font-medium capitalize transition-colors disabled:text-slate-300 disabled:cursor-not-allowed ${
                        current ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100 disabled:hover:bg-transparent"
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between mb-4">
                <button type="button" onClick={() => navigateMonth(-1)} aria-label={t("previousMonth")} className={NAV_BUTTON}>
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setPickingMonth(true)}
                    aria-label={`${MONTHS[viewDate.getMonth()]} ${viewDate.getFullYear()}: ${t("chooseMonth")}`}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-slate-900 capitalize hover:bg-slate-100 transition-colors"
                  >
                    {MONTHS[viewDate.getMonth()]} {viewDate.getFullYear()}
                    <svg className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  <div className="text-xs text-slate-500">
                    {selectingStart ? t("selectCheckInDate") : t("selectCheckOutDate")}
                  </div>
                </div>
                <button type="button" onClick={() => navigateMonth(1)} aria-label={t("nextMonth")} className={NAV_BUTTON}>
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>

              {/* Calendar Grid */}
              {renderCalendar()}

              {/* Max-length hint while picking the end date — explains WHY days
                  beyond start+maxDays are greyed out instead of leaving users to
                  click disabled cells (Wave-1 replays: repeated dead clicks). */}
              {!selectingStart && startDate && (
                <p className="mt-3 text-xs text-slate-500 text-center">
                  {routeMaxDays && routeMaxDays > placeMaxDays
                    ? t("maxDaysOrRoute", { days: placeMaxDays, route: routeMaxDays })
                    : t("maxDaysLimit", { days: maxDays })}
                </p>
              )}
            </>
          )}

          {/* Footer */}
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
            <button
              onClick={() => {
                onStartDateChange("");
                onEndDateChange("");
                setSelectingStart(true);
              }}
              className="text-sm text-slate-500 hover:text-slate-700 transition-colors"
            >
              {t("clearDates")}
            </button>
            <button
              onClick={() => setIsOpen(false)}
              className="px-4 py-2 bg-[var(--primary)] text-white text-sm font-medium rounded-lg hover:bg-[var(--primary)]/90 transition-colors"
            >
              {t("done")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
