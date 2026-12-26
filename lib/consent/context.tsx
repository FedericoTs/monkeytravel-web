"use client";

/**
 * Consent Context Provider
 *
 * Provides consent state and management functions throughout the app.
 * Handles localStorage persistence and Supabase sync for logged-in users.
 */

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from "react";
import {
  ConsentState,
  ConsentContextValue,
  ConsentBannerStatus,
  ConsentCategory,
  DEFAULT_CONSENT_STATE,
  FULL_CONSENT_STATE,
  CONSENT_CHANGE_EVENT,
  CONSENT_ORIGINS,
  type ConsentMethod,
  type ConsentOrigin,
} from "./types";

/**
 * Validate before use: a missed call site should degrade to "card", not
 * serialise a MouseEvent into the column (every handler here is also a
 * plausible onClick target).
 */
function asOrigin(value: unknown): ConsentOrigin {
  return CONSENT_ORIGINS.includes(value as ConsentOrigin) ? (value as ConsentOrigin) : "card";
}
import {
  loadLocalConsent,
  saveLocalConsent,
  clearLocalConsent,
  syncConsentToSupabase,
  loadConsentFromSupabase,
} from "./storage";
import { buildConsentEvent, sendConsentEvent } from "./consent-event-client";
import type { ConsentEventKind, ConsentEventPayload } from "./consent-event-schema";

/**
 * Consent context with default values
 */
const ConsentContext = createContext<ConsentContextValue>({
  consent: DEFAULT_CONSENT_STATE,
  hasConsented: false,
  bannerStatus: "visible",
  acceptAll: () => {},
  acceptEssentialOnly: () => {},
  updateCategory: () => {},
  saveSettings: () => {},
  openSettings: () => {},
  closeSettings: () => {},
  resetConsent: () => {},
});

// CONSENT_CHANGE_EVENT is defined in ./types (so instrumentation-client.ts
// can subscribe without React) and re-exported at the bottom of this file.

/**
 * Dispatch consent change event for analytics listeners
 */
function dispatchConsentChange(consent: ConsentState): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CONSENT_CHANGE_EVENT, { detail: consent })
    );
  }
}

/**
 * Run `fn` once, after the browser has painted the frame the current tap
 * produced: a frame callback runs just before the paint, a task queued from it
 * runs after. A hidden tab paints no frame and a page being left may not get
 * one, so the timer and pagehide run it too.
 */
function afterNextPaint(fn: () => void): void {
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    window.removeEventListener("pagehide", run);
    fn();
  };
  window.addEventListener("pagehide", run);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => setTimeout(run, 0));
  }
  setTimeout(run, 1000);
}

/**
 * What a decision sets off: the change event (the tags and PostHog listen to
 * it), the decision's record, and the account's copy when signed in.
 */
function announceConsent(
  consent: ConsentState,
  event: ConsentEventPayload,
  userId: string | null | undefined
): void {
  dispatchConsentChange(consent);
  sendConsentEvent(event);
  if (userId) syncConsentToSupabase(userId, consent);
}

/**
 * Consent Provider Props
 */
interface ConsentProviderProps {
  children: ReactNode;
  userId?: string | null;
}

/**
 * Consent Provider Component
 */
export function ConsentProvider({ children, userId }: ConsentProviderProps) {
  const [consent, setConsent] = useState<ConsentState>(DEFAULT_CONSENT_STATE);
  const [hasConsented, setHasConsented] = useState(false);
  const [bannerStatus, setBannerStatus] = useState<ConsentBannerStatus>("hidden");

  // Load consent on mount
  useEffect(() => {
    async function initializeConsent() {
      // First try localStorage
      const localRecord = loadLocalConsent();

      if (localRecord) {
        setConsent(localRecord.consent);
        setHasConsented(true);
        setBannerStatus("hidden");
        dispatchConsentChange(localRecord.consent);
      }

      // If logged in, sync with Supabase
      if (userId) {
        const remoteConsent = await loadConsentFromSupabase(userId);

        if (remoteConsent) {
          // If we have both, use the local one but sync to remote
          if (localRecord) {
            // Local exists - sync it to remote
            await syncConsentToSupabase(userId, localRecord.consent);
          } else {
            // No local but remote exists - use remote and save locally
            setConsent(remoteConsent);
            setHasConsented(true);
            setBannerStatus("hidden");
            saveLocalConsent(remoteConsent, "synced_from_account");
            dispatchConsentChange(remoteConsent);
          }
        } else if (localRecord) {
          // Local exists but no remote - sync to remote
          await syncConsentToSupabase(userId, localRecord.consent);
        }
      }

      // No consent anywhere: the banner itself waits for the page's own
      // paint before mounting (CookieConsentBanner), so no delay here.
      if (!localRecord && (!userId || !(await loadConsentFromSupabase(userId || "")))) {
        setBannerStatus("visible");
      }
    }

    initializeConsent();
  }, [userId]);

  // The card's two answers (and the minimised bar's). The tap itself only
  // hides the card and keeps the choice; what the choice sets off waits for
  // that to be painted, or it holds the card on screen.
  const decide = useCallback(
    (newConsent: ConsentState, method: ConsentMethod, kind: ConsentEventKind, origin?: ConsentOrigin) => {
      setConsent(newConsent);
      setHasConsented(true);
      setBannerStatus("hidden");
      saveLocalConsent(newConsent, method);
      // Built now, so it names the page the choice was made on.
      const event = buildConsentEvent(kind, newConsent, { origin: asOrigin(origin) });
      afterNextPaint(() => announceConsent(newConsent, event, userId));
    },
    [userId]
  );

  const acceptAll = useCallback(
    (origin?: ConsentOrigin) => decide(FULL_CONSENT_STATE, "banner_accept_all", "accept_all", origin),
    [decide]
  );

  const acceptEssentialOnly = useCallback(
    (origin?: ConsentOrigin) => decide(DEFAULT_CONSENT_STATE, "banner_essential_only", "essential_only", origin),
    [decide]
  );

  // Update specific category
  const updateCategory = useCallback(
    (category: Exclude<ConsentCategory, "essential">, enabled: boolean) => {
      setConsent((prev) => {
        const newConsent = { ...prev, [category]: enabled };
        // Persist the toggle so a reload keeps it, but do NOT record a
        // decision here: one event per toggle is why settings_saved read as
        // 2 in seven days and meant nothing. The decision is saveSettings().
        saveLocalConsent(newConsent, "settings_modal");
        dispatchConsentChange(newConsent);

        // Sync to Supabase if logged in
        if (userId) {
          syncConsentToSupabase(userId, newConsent);
        }

        return newConsent;
      });
    },
    [userId]
  );

  /**
   * Commit the granular choice. Closing the modal is not enough:
   * closeSettings falls back to "visible" while hasConsented is false, so
   * switching everything off and pressing Save would bring the banner
   * straight back, for ever, while Accept All was one click and gone.
   * Refusal cannot cost more than acceptance.
   */
  const saveSettings = useCallback(() => {
    setConsent((current) => {
      saveLocalConsent(current, "settings_modal");
      dispatchConsentChange(current);
      sendConsentEvent(buildConsentEvent("settings_saved", current, { origin: "settings" }));
      if (userId) {
        syncConsentToSupabase(userId, current);
      }
      return current;
    });
    setHasConsented(true);
    setBannerStatus("hidden");
  }, [userId]);

  // Open settings modal
  const openSettings = useCallback(() => {
    setBannerStatus("settings_open");
  }, []);

  // Close settings modal
  const closeSettings = useCallback(() => {
    // If user hasn't consented yet, show banner
    // Otherwise hide everything
    setBannerStatus(hasConsented ? "hidden" : "visible");
  }, [hasConsented]);

  // Reset consent (for testing or user request)
  const resetConsent = useCallback(() => {
    clearLocalConsent();
    setConsent(DEFAULT_CONSENT_STATE);
    setHasConsented(false);
    setBannerStatus("visible");
    dispatchConsentChange(DEFAULT_CONSENT_STATE);
  }, []);

  const value: ConsentContextValue = {
    consent,
    hasConsented,
    bannerStatus,
    acceptAll,
    acceptEssentialOnly,
    updateCategory,
    saveSettings,
    openSettings,
    closeSettings,
    resetConsent,
  };

  // Always the same element. This used to return <>{children}</> until the
  // stored consent had loaded and the Provider after: the tree changed shape on
  // every page load, so React unmounted and remounted the whole page below it
  // (all local state lost, every mount effect run again). Until loading
  // finishes the state is the conservative default (nothing consented, banner
  // hidden), so there is still no analytics flash and no banner flash.
  return (
    <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>
  );
}

/**
 * Hook to access consent context
 */
export function useConsent(): ConsentContextValue {
  const context = useContext(ConsentContext);
  if (!context) {
    throw new Error("useConsent must be used within a ConsentProvider");
  }
  return context;
}

/**
 * Hook to check if a specific category is consented
 */
export function useConsentCategory(
  category: keyof ConsentState
): boolean {
  const { consent } = useConsent();
  return consent[category];
}

/**
 * Hook to listen for consent changes
 */
export function useConsentListener(
  callback: (consent: ConsentState) => void
): void {
  useEffect(() => {
    function handleChange(event: CustomEvent<ConsentState>) {
      callback(event.detail);
    }

    window.addEventListener(
      CONSENT_CHANGE_EVENT,
      handleChange as EventListener
    );

    return () => {
      window.removeEventListener(
        CONSENT_CHANGE_EVENT,
        handleChange as EventListener
      );
    };
  }, [callback]);
}

/**
 * Export the event name for external listeners
 */
export { CONSENT_CHANGE_EVENT };
