"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { buildPendingClaim, shareAnonymousTrip, type PendingClaim } from "@/lib/trips/anonymous-claim-client";
import { crewShareUrl, shareTokenFromUrl, totalVotes } from "@/lib/trips/crew-share";
import {
  captureAnonShareClicked,
  captureAnonShareCreated,
  captureAnonShareFailed,
  captureAnonShareCopied,
  captureAnonShareKeepClicked,
  captureAnonShareSent,
} from "@/lib/posthog/events";
import { canShareNatively, openWhatsApp } from "@/lib/share/channels";
import { sharedDays } from "@/lib/share/plan-days";
import { Spinner } from "@/components/ui/Spinner";
import { StoryWayIn } from "@/components/story/StoryWayIn";
import { assignArm, type Assignment } from "@/lib/experiments/assign";
import { createExposureReporter } from "@/lib/experiments/exposure";
import { STORY_WAY_IN } from "@/lib/experiments/registry";
import { onPostHogReady } from "@/lib/posthog/client";

const reportExposure = createExposureReporter({ post: (url, init) => fetch(url, init), onPostHog: onPostHogReady });

/** story_way_in's arm for this browser: drawn once and kept, or a link's choice (?exp_story_way_in=), or the switch. */
function drawStoryWayIn(): Assignment<(typeof STORY_WAY_IN.arms)[number]> {
  if (typeof window === "undefined") return { arm: "none", counted: false };
  let store: Storage | null = null;
  try {
    store = window.localStorage;
  } catch {
    store = null;
  }
  let asked: string | null = null;
  try {
    asked = new URLSearchParams(window.location.search).get(`exp_${STORY_WAY_IN.key}`);
  } catch {
    asked = null;
  }
  return assignArm(STORY_WAY_IN, {
    asked,
    store,
    now: Date.now(),
    random: Math.random,
    pin: process.env.NEXT_PUBLIC_EXP_STORY_WAY_IN,
  });
}

/**
 * Share control for a trip generated while signed OUT.
 *
 * This is hop one of the crew loop, which previously did not exist: an
 * anonymous planner could generate an itinerary but had no way to send it to
 * anybody, because minting a share link required an authenticated owner.
 *
 * Self-contained on purpose. The wizard's result view carries the auto-save
 * state machine, the mobile sticky bar and several conversion experiments;
 * dropping a closed component beside the save CTA keeps this feature's blast
 * radius off that logic entirely.
 *
 * The copy deliberately pairs the capability with its limit — anyone with the
 * link can look and vote, and keeping or editing the trip needs an account.
 * That is the signup pull, and hiding it would just produce confused users who
 * think they already saved something.
 */

interface Props {
  trip: {
    title: string;
    description?: string;
    destination: string;
    startDate: string;
    endDate: string;
    itinerary: unknown[];
    coverImageUrl?: string | null;
    /** Language the itinerary was generated in — stored as trip_meta.locale (Phase 1.3). */
    locale?: string;
  };
  /** Fired with the share URL once minted, so the parent can log conversion. */
  onShared?: (pending: PendingClaim) => void;
  /** "Keep this trip, free": opens the sign-up path. The row renders only when provided. */
  onKeep?: () => void;
  /**
   * "crew" reframes the same account-free link as a request for votes.
   *
   * Voting on the anonymous share needs no account, unlike the invite system.
   * So the crew ask rides the anonymous share rather than the invite system,
   * and the link carries ?vote=1 so the landing page leads with voting.
   */
  mode?: "share" | "crew";
  /**
   * A link already minted in THIS session. More than one of these buttons can
   * be on screen at once (the header action and the assistant bridge), and
   * each mint creates a real ownerless trip row while the browser keeps only
   * the LAST claim token — so a second mint would strand the first trip and
   * inflate the anonymous-share counts. Given this, the button skips straight
   * to its ready state and shows the same link.
   */
  existingShareUrl?: string | null;
  /**
   * In a bar, where the link's controls would take the bar's room: they open
   * as a panel over the page instead, "below" the button (the header) or
   * "above" it (the phone's bottom bar), and the button stays as it was.
   * Without it the controls take the button's place.
   */
  panel?: "above" | "below";
  className?: string;
}

const TRIGGER =
  "flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-2.5 font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50";

function ShareIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M8.684 13.342a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
      />
    </svg>
  );
}

export default function AnonymousShareButton({
  trip,
  onShared,
  onKeep,
  existingShareUrl,
  mode = "share",
  panel,
  className = "",
}: Props) {
  const crew = mode === "crew";
  const t = useTranslations("trips");
  const tButtons = useTranslations("common.buttons");
  // Whether the panel also offers the trip's story, for friends who aren't coming (story_way_in).
  const [storyTest] = useState(drawStoryWayIn);
  const [state, setState] = useState<"idle" | "creating" | "ready" | "error">("idle");
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // The panel a bar's button opens. It opens by itself only when the link was
  // just made and there is something to say or do: the link is copied, or the
  // phone's share sheet refused.
  const [open, setOpen] = useState(false);
  // The link went to the clipboard as it was made: the panel says so while it stays open.
  const [autoCopied, setAutoCopied] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const closePanel = useCallback(() => {
    setOpen(false);
    setAutoCopied(false);
  }, []);

  // Escape, or a press anywhere else, closes the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePanel();
    };
    const onPress = (event: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) closePanel();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress);
    };
  }, [open, closePanel]);
  // Votes cast on the link so far. The crew loop only closes if the planner
  // has a reason to come back: they send the link, friends vote without an
  // account, and this is what they see on return.
  const [voteCount, setVoteCount] = useState(0);

  // Adopt a link another instance already minted — DERIVED, not synced into
  // state: an effect that mirrors a prop into state is a second source of
  // truth that renders one frame stale, and here it also trips the
  // set-state-in-effect rule.
  const rawUrl = shareUrl ?? existingShareUrl ?? null;
  // A crew link carries ?vote=1, which tells /shared to lead with the vote
  // prompt. The token is untouched, so the link opens the same trip either way.
  const effectiveUrl = crewShareUrl(rawUrl, mode);
  const effectiveState = state === "creating" ? "creating" : effectiveUrl ? "ready" : state;

  const shareToken = shareTokenFromUrl(rawUrl);

  // story_way_in is counted where its arms first differ: the link's controls on screen (a bar's panel open, or in
  // the button's place). A share sent straight from the phone's sheet shows no controls, so it isn't counted.
  const controlsShown = effectiveState === "ready" && Boolean(effectiveUrl) && (!panel || open);
  useEffect(() => {
    if (controlsShown && shareToken) reportExposure(STORY_WAY_IN, storyTest);
  }, [controlsShown, shareToken, storyTest]);

  // Read the tally on mount and again whenever the planner comes back.
  // Coming back IS the signal: they leave for a messaging app to send the
  // link and return here, which is exactly when new votes are worth showing.
  // No polling timer, so nothing to leak and nothing to throttle.
  //
  // Both events, because neither covers the main case alone: window "focus"
  // misses a mobile browser resuming from the background (notably iOS
  // Safari), and that — send it in WhatsApp, come back — is precisely how
  // this link gets shared. "visibilitychange" is the reliable half there.
  useEffect(() => {
    if (!crew || !shareToken) return;
    let cancelled = false;

    const read = async () => {
      try {
        const res = await fetch(`/api/shared/${shareToken}/votes`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const json = await res.json();
        if (cancelled) return;
        // Read both shapes: this codebase wraps some routes in `data` and
        // some not, and guessing wrong would silently show zero forever.
        setVoteCount(totalVotes(json?.data?.tallies ?? json?.tallies));
      } catch {
        /* the count is a bonus, never an error the planner has to see */
      }
    };

    const onReturn = () => {
      // Both handlers can fire for one switch; skip the duplicate rather than
      // sending two identical reads.
      if (document.visibilityState === "hidden") return;
      void read();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    void read();

    return () => {
      cancelled = true;
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [crew, shareToken]);

  // Shared shape for every event in this loop, so click / mint / send are
  // directly comparable in a funnel without re-deriving properties per call.
  const analyticsBase = {
    destination: trip.destination,
    duration_days: Array.isArray(trip.itinerary) ? trip.itinerary.length : 0,
  };

  // The words that go with the link, so a chat says what it is and that no
  // account is needed to vote, instead of arriving as a bare URL: where each
  // day goes, when the plan names its places.
  const messageFor = (url: string) => {
    const shared = sharedDays(Array.isArray(trip.itinerary) ? trip.itinerary : []);
    const days = [
      ...shared.days.map(({ n, city, places }) =>
        city
          ? t("wizard.result.shareDayInCity", { n, city, places: places.join(", ") })
          : t("wizard.result.shareDay", { n, places: places.join(", ") })
      ),
      ...(shared.more > 0 ? [t("wizard.result.shareMoreDays", { count: shared.more })] : []),
    ].join("\n");
    const values = { destination: trip.destination, url, days };
    if (shared.days.length === 0) {
      return crew ? t("wizard.result.shareCrewMessage", values) : t("wizard.result.shareAnonMessage", values);
    }
    return crew ? t("wizard.result.shareCrewMessageDays", values) : t("wizard.result.shareAnonMessageDays", values);
  };

  /** "refused" when the phone wouldn't open its sheet (the tap that started it went stale): a fresh tap will. */
  async function sendNatively(url: string): Promise<"sent" | "closed" | "refused"> {
    try {
      await navigator.share({ text: messageFor(url) });
      void captureAnonShareSent({ ...analyticsBase, channel: "native" });
      return "sent";
    } catch (err) {
      return err instanceof DOMException && err.name === "AbortError" ? "closed" : "refused";
    }
  }

  function sendOnWhatsApp(url: string) {
    if (!openWhatsApp(messageFor(url))) return;
    void captureAnonShareSent({ ...analyticsBase, channel: "whatsapp" });
    closePanel();
  }

  async function handleShare() {
    if (state === "creating") return; // re-entry guard: minting creates a row
    setState("creating");
    // Captured after the guard so a double-press cannot inflate the
    // denominator the mint rate is measured against.
    void captureAnonShareClicked(analyticsBase);
    try {
      const result = await shareAnonymousTrip({
        intent: mode,
        title: trip.title,
        description: trip.description,
        destination: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        itinerary: trip.itinerary,
        coverImageUrl: trip.coverImageUrl ?? null,
        locale: trip.locale,
      });
      setShareUrl(result.shareUrl);
      setState("ready");
      void captureAnonShareCreated({ ...analyticsBase, trip_id: result.tripId });
      onShared?.(buildPendingClaim(result, trip));
      // A phone hands the link straight to its share sheet; elsewhere it is
      // copied, and WhatsApp is one tap away. In a bar the panel opens to say
      // so, or to offer its buttons for a fresh tap when the sheet refused.
      const url = crewShareUrl(result.shareUrl, mode) ?? result.shareUrl;
      if (canShareNatively()) {
        if ((await sendNatively(url)) === "refused") setOpen(true);
      } else {
        setAutoCopied(await copy(url, "auto"));
        setOpen(true);
      }
    } catch (err) {
      setState("error");
      void captureAnonShareFailed({
        ...analyticsBase,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  async function copy(url: string, trigger: "auto" | "manual"): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      // Only the successful write counts as distribution — a blocked
      // clipboard means the link never left the page.
      void captureAnonShareCopied({ ...analyticsBase, trigger });
      window.setTimeout(() => setCopied(false), 2200);
      return true;
    } catch {
      /* clipboard blocked — the input below is selectable as the fallback */
      return false;
    }
  }

  const label = crew ? t("wizard.result.shareCrewCta") : t("wizard.result.shareAnonCta");

  if (effectiveState === "ready" && effectiveUrl) {
    const controls = (
      <>
        <div className="flex items-center gap-2">
          <input
            readOnly
            value={effectiveUrl}
            onFocus={(e) => e.currentTarget.select()}
            aria-label={label}
            className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700"
          />
          <button
            type="button"
            onClick={() => copy(effectiveUrl, "manual")}
            className="shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
          >
            {copied ? t("wizard.result.shareAnonCopied") : t("wizard.result.shareAnonCopy")}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => sendOnWhatsApp(effectiveUrl)}
            className="inline-flex min-h-[40px] pointer-coarse:min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            {t("wizard.result.shareSendWhatsapp")}
          </button>
          {canShareNatively() && (
            <button
              type="button"
              onClick={() => void sendNatively(effectiveUrl).then((went) => went === "sent" && closePanel())}
              className="inline-flex min-h-[40px] pointer-coarse:min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              {t("wizard.result.shareSendNative")}
            </button>
          )}
        </div>
        <p className="text-xs text-slate-500">
          {crew ? t("wizard.result.shareCrewHint") : t("wizard.result.shareAnonHint")}
        </p>
        {crew && voteCount > 0 && (
          <a
            href={effectiveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--foreground)] underline underline-offset-2"
          >
            <span aria-hidden>🗳️</span>
            {t("wizard.result.shareCrewVotes", { count: voteCount })}
          </a>
        )}
        {/* The ask that was missing: a signed-out share used to end with
            nothing offering to keep the trip. Same sign-up path as the Save
            button. */}
        {onKeep && (
          <div
            className="mt-1 flex flex-col gap-2 rounded-xl border border-[var(--primary)]/20 bg-[var(--background-warm)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            data-anon-share-keep
          >
            <p className="text-sm text-slate-700">{t("wizard.result.shareAnonKeepPrompt")}</p>
            <button
              type="button"
              onClick={() => {
                void captureAnonShareKeepClicked(analyticsBase);
                closePanel();
                onKeep();
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-[var(--primary)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary)]/90"
            >
              {t("wizard.result.shareAnonKeepCta")}
            </button>
          </div>
        )}
        {/* Last, under the ask to keep the plan: the trip's story, for friends who aren't coming. */}
        {storyTest.arm === "story" && shareToken && (
          <StoryWayIn
            token={shareToken}
            from="planner"
            newTab
            className="mt-1 flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
          />
        )}
      </>
    );
    if (!panel) return <div className={`flex flex-col gap-2 ${className}`}>{controls}</div>;
    return (
      <div ref={boxRef} className={`relative flex flex-col gap-1.5 ${className}`}>
        <button type="button" onClick={() => (open ? closePanel() : setOpen(true))} aria-expanded={open} aria-controls={panelId} className={TRIGGER}>
          <ShareIcon />
          {label}
          {crew && voteCount > 0 && (
            <span aria-hidden="true" className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
              🗳️ {voteCount}
            </span>
          )}
        </button>
        {open && (
          <div
            id={panelId}
            role="group"
            aria-label={label}
            data-share-panel={panel}
            className={`absolute z-50 ${panel === "below" ? "right-0 top-full mt-5 w-96 max-w-[calc(100vw-2rem)]" : "inset-x-0 bottom-full mb-5"}`}
          >
            <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <p role="status" className="text-sm font-semibold text-slate-800">
                  {autoCopied ? t("wizard.result.shareAnonCopiedLine") : label}
                </p>
                <button
                  type="button"
                  onClick={closePanel}
                  aria-label={tButtons("close")}
                  className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
                >
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              {controls}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <button type="button" onClick={handleShare} disabled={effectiveState === "creating"} className={TRIGGER}>
        {effectiveState === "creating" ? (
          <>
            <Spinner className="w-4 h-4" />
            {t("wizard.result.shareAnonCreating")}
          </>
        ) : (
          <>
            <ShareIcon />
            {label}
          </>
        )}
      </button>
      {effectiveState === "error" && (
        <p role="alert" className="text-xs text-rose-600">
          {t("wizard.result.shareAnonError")}
        </p>
      )}
    </div>
  );
}
