"use client";

import { Bus, Car } from "lucide-react";
import { useTranslations } from "next-intl";
import type { GettingAround } from "@/types";

interface GettingAroundToggleProps {
  /**
   * The way the legs between stops are drawn now: the owner's choice, or the page's own for the trip's cities; null
   * when the page's own differs by day, and then neither way is pressed.
   */
  value: GettingAround | null;
  onChange: (next: GettingAround) => void;
  /** While a choice is being saved. */
  saving?: boolean;
  className?: string;
}

const WAYS: ReadonlyArray<{ way: GettingAround; Icon: typeof Bus }> = [
  { way: "transit", Icon: Bus },
  { way: "car", Icon: Car },
];

/**
 * How the owner gets between stops: public transport or a car. The legs between stops follow it (hops of more than
 * a walk drawn by public transport or as drives), on this page and for everyone the trip is shared with.
 */
export function GettingAroundToggle({ value, onChange, saving = false, className = "" }: GettingAroundToggleProps) {
  const t = useTranslations("trips.detail.gettingAround");
  return (
    <div role="group" aria-label={t("label")} className={`flex flex-wrap items-center gap-2 text-sm ${className}`}>
      <span className="text-slate-600">{t("label")}</span>
      {WAYS.map(({ way, Icon }) => {
        const chosen = value === way;
        return (
          <button
            key={way}
            type="button"
            aria-pressed={chosen}
            disabled={saving}
            onClick={() => {
              if (!chosen) onChange(way);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium transition-colors pointer-coarse:min-h-[44px] disabled:opacity-60 ${
              chosen ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {t(way)}
          </button>
        );
      })}
    </div>
  );
}
