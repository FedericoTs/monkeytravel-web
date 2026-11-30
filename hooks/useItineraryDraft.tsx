"use client";

import { useState, useEffect, useCallback } from "react";
import { useTranslations, useLocale } from "next-intl";
import type { GeneratedItinerary, TripAnchor, TripStay } from "@/types";
import { safeGet, safeRemove } from "@/lib/safe-storage";
import type { ChosenTripIntent } from "@/lib/wizard/answers";

const DRAFT_KEY = "monkeytravel-itinerary-draft";
// 7 days, not 24 hours: most signed-out planners who come back on a later day
// return within a week, and a shorter window would delete their itinerary on
// read, leaving a blank form for someone who already generated one. 7 days is
// also the most worth buying: Safari's ITP caps script-writable storage at 7
// days from last use, so a longer TTL would only be honoured in some browsers.
const DRAFT_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface ItineraryDraft {
  generatedItinerary: GeneratedItinerary;
  destination: string;
  startDate: string;
  endDate: string;
  pace: string;
  vibes: string[];
  budgetTier: string;
  /**
   * Wizard travel-style preset. Optional for back-compat with older drafts
   * (they restore as undefined → treated as "classic" in the wizard).
   */
  travelStyle?: "classic" | "backpacker";
  /**
   * F1 fixed commitments (anchored trips). Optional for back-compat with
   * older drafts. Must survive the auth round trip so the post-signup save
   * still persists trip_meta.anchors (same lesson as travelStyle above).
   */
  anchors?: TripAnchor[];
  /**
   * P3a must-do wishlist from step 2. Optional for back-compat; same auth
   * round-trip survival reasoning as anchors above.
   */
  mustDos?: string[];
  /** Diets from step 2; must survive the signup redirect like the must-dos. */
  dietary?: string[];
  /**
   * "Who's coming?" answer from step 1. Same round-trip lesson as travelStyle
   * and anchors above: the wizard remounts with fresh state after the signup
   * redirect, so anything not in the draft is silently reset. Without this the
   * answer would be lost for exactly the users who complete signup — i.e. the
   * ones whose trips actually get saved — biasing the solo-vs-group read
   * toward "unspecified" precisely where the evidence matters.
   */
  tripIntent?: ChosenTripIntent | "unspecified";
  /** When they arrive and leave, as the wizard had them (read back with isArrival / isDeparture). */
  arrival?: string | null;
  departure?: string | null;
  /** A family's children's ages from step 1, read back through childAgeBands (lib/wizard/answers.ts). */
  childrenAges?: string[];
  /** A special trip and its day, as the wizard had them (read back with tripOccasion). */
  occasion?: string | null;
  occasionDate?: string | null;
  /** Dates pencilled in rather than chosen; must survive the signup redirect like the rest. */
  flexibleDates?: boolean;
  /** Where they're staying, when they said (read back through lib/trips/stay.ts readStay). */
  stay?: TripStay | null;
  savedAt: number;
  userId?: string;
}

interface UseItineraryDraftReturn {
  draft: ItineraryDraft | null;
  saveDraft: (data: Omit<ItineraryDraft, "savedAt">) => void;
  clearDraft: () => void;
  hasDraft: boolean;
  isExpired: boolean;
  restoreDraft: () => ItineraryDraft | null;
}

export function useItineraryDraft(userId?: string): UseItineraryDraftReturn {
  const [draft, setDraft] = useState<ItineraryDraft | null>(null);
  const [isExpired, setIsExpired] = useState(false);

  // Load draft from localStorage on mount
  useEffect(() => {
    try {
      // safeGet, not localStorage.getItem: a blocked store means "no draft",
      // which is a state this hook already handles. Reading it as a THROW
      // instead logged "Failed to load draft" on every mount for anyone
      // browsing with storage off, and buried a real parse failure in noise.
      const stored = safeGet(DRAFT_KEY);
      if (stored) {
        const parsed: ItineraryDraft = JSON.parse(stored);

        // Check if draft is expired
        const now = Date.now();
        if (now - parsed.savedAt > DRAFT_EXPIRY_MS) {
          setIsExpired(true);
          safeRemove(DRAFT_KEY);
          return;
        }

        // Check if draft belongs to current user (if userId provided)
        if (userId && parsed.userId && parsed.userId !== userId) {
          // Draft belongs to different user, don't restore
          return;
        }

        setDraft(parsed);
      }
    } catch (error) {
      console.error("Failed to load draft:", error);
      // safeRemove, not localStorage.removeItem: if storage is what threw
      // above — Safari with "block all cookies" makes the identifier
      // unresolvable — then the bare call throws AGAIN, out of the catch,
      // where nothing is left to handle it. The recovery path becomes the
      // crash. Same class as JAVASCRIPT-NEXTJS-28.
      safeRemove(DRAFT_KEY);
    }
  }, [userId]);

  // Save draft to localStorage
  const saveDraft = useCallback((data: Omit<ItineraryDraft, "savedAt">) => {
    try {
      const draftData: ItineraryDraft = {
        ...data,
        savedAt: Date.now(),
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draftData));
      setDraft(draftData);
      setIsExpired(false);
    } catch (error) {
      console.error("Failed to save draft:", error);
    }
  }, []);

  // Clear draft from localStorage
  const clearDraft = useCallback(() => {
    try {
      localStorage.removeItem(DRAFT_KEY);
      setDraft(null);
      setIsExpired(false);
    } catch (error) {
      console.error("Failed to clear draft:", error);
    }
  }, []);

  // Restore draft (returns the draft data for use)
  const restoreDraft = useCallback((): ItineraryDraft | null => {
    if (draft && !isExpired) {
      return draft;
    }
    return null;
  }, [draft, isExpired]);

  return {
    draft,
    saveDraft,
    clearDraft,
    hasDraft: !!draft && !isExpired,
    isExpired,
    restoreDraft,
  };
}

// Recovery modal component for when user has a draft
export function DraftRecoveryBanner({
  draft,
  onRestore,
  onDiscard,
}: {
  draft: ItineraryDraft;
  onRestore: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("trips");
  const locale = useLocale();
  const [openedAt] = useState(() => Date.now());

  const formatDate = (dateString: string) => {
    // Parse as LOCAL midnight (no trailing Z) to avoid an off-by-one, and
    // format in the visitor's locale instead of a hardcoded en-US.
    return new Date(`${dateString}T00:00:00`).toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
    });
  };

  const formatSavedTime = (timestamp: number) => {
    const diff = openedAt - timestamp;
    const minutes = Math.floor(diff / (1000 * 60));
    const hours = Math.floor(diff / (1000 * 60 * 60));

    if (minutes < 1) return t("wizard.draftRecovery.justNow");
    if (minutes < 60) return t("wizard.draftRecovery.minutesAgo", { minutes });
    if (hours < 24) return t("wizard.draftRecovery.hoursAgo", { hours });
    return t("wizard.draftRecovery.yesterday");
  };

  return (
    <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 rounded-2xl p-5 mb-6 animate-fade-in-up">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
          <svg
            className="w-6 h-6 text-amber-600"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        </div>

        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-amber-900 mb-1">
            {t("wizard.draftRecovery.title")}
          </h3>
          <p className="text-sm text-amber-800 mb-3">
            {t("wizard.draftRecovery.descPrefix")}{" "}
            <span className="font-medium">{draft.destination}</span>
            {" · "}
            {formatDate(draft.startDate)} – {formatDate(draft.endDate)}
          </p>

          <div className="flex items-center gap-2 text-xs text-amber-600 mb-4">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            {t("wizard.draftRecovery.savedPrefix")} {formatSavedTime(draft.savedAt)}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={onRestore}
              className="px-4 py-2.5 bg-amber-600 text-white font-medium rounded-xl hover:bg-amber-700 transition-colors shadow-sm"
            >
              {t("wizard.draftRecovery.restore")}
            </button>
            <button
              onClick={onDiscard}
              className="px-4 py-2.5 bg-white text-amber-700 font-medium rounded-xl border border-amber-200 hover:bg-amber-50 transition-colors"
            >
              {t("wizard.draftRecovery.startFresh")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
