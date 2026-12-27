"use client";

import { useFormatter, useTranslations } from "next-intl";
import { MapPinOff } from "lucide-react";

/** Names the must-dos the plan left out because no day of the trip can reach them: silence reads as a miss. */
export default function TooFarNote({ places, className = "" }: { places: unknown; className?: string }) {
  const t = useTranslations("trips.wizard.result");
  const format = useFormatter();
  const named = Array.isArray(places) ? places.filter((p): p is string => typeof p === "string" && p.trim() !== "") : [];
  if (named.length === 0) return null;
  return (
    <p data-testid="too-far" className={`flex items-start gap-2 text-sm text-[var(--foreground)] ${className}`}>
      <MapPinOff className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--secondary-ink)]" aria-hidden="true" />
      <span>{t("tooFar", { count: named.length, places: format.list(named) })}</span>
    </p>
  );
}
