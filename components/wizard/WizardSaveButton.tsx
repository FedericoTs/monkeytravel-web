"use client";

import { useTranslations } from "next-intl";
import { Spinner } from "@/components/ui/Spinner";
import type { AutoSaveStatus } from "@/hooks/useAutoSaveTrip";
import { Link } from "@/lib/i18n/routing";
import { cn } from "@/lib/utils";

/** Size and hover styles per place: the desktop sticky header, or the full-width phone bar. */
const PLACEMENT = {
  header: {
    shape: "px-6 py-2.5 rounded-xl font-medium flex items-center gap-2",
    icon: "w-4 h-4",
    savedHover: "hover:bg-emerald-600",
    saveHover: "hover:bg-[var(--primary)]/90",
  },
  bar: {
    shape: "flex-1 py-3 rounded-xl font-semibold flex items-center justify-center gap-2",
    icon: "w-5 h-5",
    savedHover: "",
    saveHover: "",
  },
} as const;

/**
 * The result view's main action, in the planner's one main-button colour:
 * coral with a white label, as Continue and Generate are. With auto-save on it follows that save:
 * View trip once the trip is stored, Saving while it is, Retry when it
 * failed. Otherwise (auto-save off, or nothing stored yet, as for a signed-out
 * planner) it is the manual Save, or, given onEmail, "Email me this plan" in its place.
 */
export default function WizardSaveButton({
  placement,
  autoSave,
  onSave,
  saving,
  onEmail,
}: {
  placement: keyof typeof PLACEMENT;
  /** The auto-save arm's state; null when that arm is off. */
  autoSave: { savedTripId: string | null; status: AutoSaveStatus; retry: () => void } | null;
  onSave: () => void;
  /** The manual save is under way. */
  saving: boolean;
  /** The plan-email draw's email arm, for a signed-out planner's kept plan: the button asks for the plan by email. */
  onEmail?: () => void;
}) {
  const t = useTranslations("trips");
  const { shape, icon, savedHover, saveHover } = PLACEMENT[placement];

  if (autoSave?.savedTripId && autoSave.status !== "saving") {
    return (
      <Link
        href={`/trips/${autoSave.savedTripId}`}
        className={cn(shape, "bg-emerald-500 text-white", savedHover, "transition-colors shadow-lg shadow-emerald-500/25")}
      >
        {t("result.savedViewTrip")}
        <svg className={icon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
        </svg>
      </Link>
    );
  }
  if (autoSave?.status === "saving") {
    return (
      <button
        type="button"
        disabled
        className={cn(shape, "bg-[var(--primary)] text-white opacity-60 shadow-lg shadow-[var(--primary)]/25")}
      >
        <Spinner className={icon} />
        {t("result.saving")}
      </button>
    );
  }
  if (autoSave?.status === "error") {
    return (
      <button
        type="button"
        onClick={() => autoSave.retry()}
        className={cn(shape, "bg-rose-500 text-white hover:bg-rose-600 transition-colors")}
      >
        {t("result.retrySave")}
      </button>
    );
  }
  if (onEmail) {
    return (
      <button
        type="button"
        onClick={() => onEmail()}
        className={cn(shape, "bg-[var(--primary)] text-white", saveHover, "transition-colors shadow-lg shadow-[var(--primary)]/25")}
      >
        <svg className={icon} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
        </svg>
        {t("wizard.kept.emailMain")}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onSave()}
      disabled={saving}
      className={cn(shape, "bg-[var(--primary)] text-white", saveHover, "transition-colors disabled:opacity-50 shadow-lg shadow-[var(--primary)]/25")}
    >
      {saving ? (
        <>
          <Spinner className={icon} />
          {t("wizard.result.saving")}
        </>
      ) : (
        <>
          {t("wizard.result.saveTrip")}
          <svg className={icon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </>
      )}
    </button>
  );
}
