"use client";

/**
 * AI assistant on the ANONYMOUS generation-result view (pre-save).
 *
 * Talks to POST /api/ai/assistant-anon (unauthenticated, rate-limited). It can
 * answer questions AND propose edits ("make day 2 cheaper", "swap days 2 and
 * 5", "add a day in Lyngen"). One reply can change several days and the trip's
 * length. `onApplyEdits` swaps those days into the in-memory itinerary (which
 * the wizard's auto-save persists for a saved trip). With `onUndoEdits` an edit
 * applies as soon as it arrives and its card offers Undo; without it, the card
 * asks first.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { deriveRefineSuggestions } from "@/lib/trip/refine-suggestions";
import { decideAssistantBridge } from "@/lib/trip/assistant-bridge";
import { captureRefineSuggestionClicked } from "@/lib/posthog/events";
import { capture } from "@/lib/posthog/events";
import { useLocale as useLocalePrefs } from "@/lib/locale";
import { displayCurrencyFor } from "@/lib/ai/assistant/plan-costs";
import { placeLabel, type TripPlace } from "@/lib/ai/assistant/elsewhere";
import { routeDays, routeLabel, type RouteStop } from "@/lib/ai/assistant/route";
import { isModelOutageResponse } from "@/lib/ai/model-outage";
import type { Activity, ItineraryDay } from "@/types";
import type { TripFacts } from "@/lib/ai/assistant/trip-facts";
import { asksToUndo } from "@/lib/ai/assistant/message-asks";

interface AnonEdit {
  day_number: number;
  summary: string;
  activities: Activity[];
  theme?: string;
  city?: string;
}

interface AnonAssistantPanelProps {
  destination: string;
  tripTitle: string;
  days: ItineraryDay[];
  startDate?: string;
  endDate?: string;
  /**
   * Language the itinerary was generated in. Sent instead of the UI locale
   * so an edit never answers in a different language than the plan
   * (Phase 1.3). Undefined for older drafts → UI locale.
   */
  language?: string;
  /** Apply one reply's day revisions (and new trip length, if any) to the in-memory itinerary; returns an id for onUndoEdits. */
  onApplyEdits: (edits: AnonEdit[], tripLength?: number) => string | void;
  /**
   * Put the plan back as it was before an applied edit; false when the plan
   * has changed since and nothing was undone. When given, edits apply at once.
   */
  onUndoEdits?: (undoId: string) => boolean;
  /**
   * Plan the whole trip in another place the assistant offered ("Málaga,
   * Spain"), for the same dates. Without it, offered places show no button.
   */
  onPlanElsewhere?: (place: string) => void;
  /**
   * Plan the whole trip anew along a route the assistant offered (Lisboa,
   * then Porto, then Lisboa again), for the same dates. Without it, an offered
   * route shows no button.
   */
  onPlanRoute?: (route: RouteStop[], note?: string) => void;
  /**
   * Save Sprint T5: when provided, an applied edit renders a save bridge
   * ("these edits live only in this draft → save to keep them") that invokes
   * the parent's save flow. The parent passes undefined once the trip is
   * persisted (either save arm), which also hides the bridge retroactively.
   */
  onRequestSave?: () => void;
  /**
   * The deliverable. Rendered inside the post-conversation bridge so the
   * refiner can walk away WITH the plan (a share link needs no account)
   * rather than only being asked to create one. Composition, not a new
   * dependency — the parent owns the share machinery. Same pattern as
   * SharedTripView's engagementSlot.
   */
  shareSlot?: React.ReactNode;
  /**
   * A question put from elsewhere on the page, asked here once per `id`. One
   * already there when the panel appears is another plan's, and isn't asked.
   */
  asked?: { id: number; message: string } | null;
  /**
   * The planner's answers the plan was made with (who's coming, children's
   * ages, pace, budget, diet), so an edit keeps to them. The server keeps only
   * what each may be (lib/ai/assistant/trip-facts.ts).
   */
  facts?: { [K in keyof TripFacts]?: unknown };
  /** A phone's look: the title, the ideas in one row and the field, without the icon and the note. */
  compact?: boolean;
}

interface Msg {
  role: "user" | "assistant";
  text: string;
  /** Every day the reply changes. */
  edits?: AnonEdit[];
  /** The trip's new length, when the reply adds or removes days. */
  tripLength?: number;
  /** Places offered for the whole trip instead. */
  elsewhere?: TripPlace[];
  /** A new route offered for the whole trip. */
  route?: RouteStop[];
  /** What they said about the trip that the plan along the route keeps: that they go by car. */
  routeNote?: string;
  editState?: "pending" | "applied" | "discarded";
  /** From onApplyEdits, for Undo. */
  undoId?: string;
  /** Undo was refused: the plan changed after this edit. */
  undoGone?: boolean;
}

export default function AnonAssistantPanel({
  destination,
  tripTitle,
  days,
  startDate,
  endDate,
  language,
  onApplyEdits,
  onUndoEdits,
  onPlanElsewhere,
  onPlanRoute,
  onRequestSave,
  shareSlot,
  asked,
  facts,
  compact = false,
}: AnonAssistantPanelProps) {
  const t = useTranslations("trips");
  const tAssistant = useTranslations("common.ai.assistant");
  const locale = useLocale();
  const { setPreferredCurrency, preferences, exchangeRates } = useLocalePrefs();
  const [messages, setMessages] = useState<Msg[]>([]);
  // Height-capped chat: the panel used to grow unbounded with every message,
  // pushing the itinerary further off-screen each turn (replay 019f285d).
  // Cap it and keep the newest message scrolled into view.
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An answer is about the plan it was asked about, and this panel is that
  // plan's: the request ends with it, so a late answer can't change another plan.
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  // The panel is conditionally rendered only on the post-generation result
  // view, so mount === the traveller seeing the assistant.
  //
  // Save Sprint T6 (hygiene): the result subtree unmounts during every
  // `generating` pass, so this used to re-fire once per generation —
  // inflating "opened" counts for multi-generation sessions. A sessionStorage
  // once-flag caps it at one per browser session. Event name + properties
  // unchanged. If storage is blocked (private mode) we keep the legacy
  // fire-per-mount behavior rather than losing the event entirely.
  useEffect(() => {
    try {
      if (sessionStorage.getItem("mt_assistant_opened_captured") === "1") return;
      sessionStorage.setItem("mt_assistant_opened_captured", "1");
    } catch {
      // Storage unavailable — fall through to the capture below.
    }
    capture("anon_assistant_opened", { destination, day_count: days.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchMessage = (idx: number, patch: Partial<Msg>) =>
    setMessages((m) => m.map((msg, i) => (i === idx ? { ...msg, ...patch } : msg)));
  const setEditState = (idx: number, state: "applied" | "discarded") => patchMessage(idx, { editState: state });

  const ask = async (message: string) => {
    const q = message.trim();
    if (!q || loading) return;
    setError(null);
    setInput("");
    // "Switch it back": the newest change taken back as its Undo button does, with no question to the model, which
    // would rebuild the plan and lose what the change left alone.
    const undoAt = messages.reduce((last, msg, idx) => (msg.editState === "applied" ? idx : last), -1);
    const undoable = undoAt >= 0 ? messages[undoAt] : undefined;
    if (onUndoEdits && undoable?.undoId && asksToUndo(q)) {
      const undone = onUndoEdits(undoable.undoId);
      if (undone) {
        capture("anon_assistant_edit_undone", {
          destination,
          day_number: undoable.edits?.[0]?.day_number,
          day_count: undoable.edits?.length ?? 0,
          via: "words",
        });
      }
      setMessages((m) => [
        ...m.map((msg, i) =>
          i !== undoAt ? msg : undone ? { ...msg, editState: "pending" as const, undoId: undefined } : { ...msg, undoId: undefined, undoGone: true }
        ),
        { role: "user", text: q },
        { role: "assistant", text: undone ? t("assistant.undoneByWords") : t("assistant.undoGone") },
      ]);
      return;
    }
    // The conversation so far, so "yes" or "No I mean…" can be understood
    // (the model used to see only this one message). Before the last six
    // messages, the traveller's own: a 23:00 arrival still holds.
    const earlier = messages.slice(0, -6).filter((m) => m.role === "user").slice(-10);
    const history = [...earlier, ...messages.slice(-6)].map((m) => ({ role: m.role, text: m.text.slice(0, 1500) }));
    // The route offered last, unless the trip's length has changed since: the next change to it builds on it.
    const newest = [...messages].reverse().find((m) => m.route || m.tripLength !== undefined);
    setMessages((m) => [...m, { role: "user", text: q }]);
    capture("anon_assistant_question_asked", { destination, message_length: q.length });
    setLoading(true);
    const asking = new AbortController();
    request.current = asking;
    try {
      const res = await fetch("/api/ai/assistant-anon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: asking.signal,
        body: JSON.stringify({
          message: q,
          destination,
          tripTitle,
          days,
          startDate,
          endDate,
          locale: language ?? locale,
          history,
          // The server then words a finished edit as done, which it will be.
          autoApply: !!onUndoEdits,
          // So figures in the answer match the prices on the page.
          display: displayCurrencyFor(days, preferences?.preferredCurrency, exchangeRates),
          // Who the trip is for, so an edit fits them.
          ...(facts ? { trip: facts } : {}),
          ...(newest?.route ? { offeredRoute: newest.route } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (asking.signal.aborted) return;
      if (!res.ok) {
        // The server's text is English and never reached the reader (its
        // `error` is a string); a daily cap read "try again in a moment".
        const reason = typeof data?.reason === "string" ? data.reason : "";
        setError(
          res.status === 429 && reason === "daily_anon"
            ? t("assistant.limitDailyAnon")
            : res.status === 429 && reason === "daily_user"
              ? t("assistant.limitDailyUser")
              : isModelOutageResponse(data)
                ? tAssistant("errors.modelOutage")
                : res.status >= 500
                  ? t("assistant.errorBig")
                  : t("assistant.errorMsg")
        );
        setInput(q);
        return;
      }
      const payload = data?.data ?? data ?? {};
      const reply: string = payload.reply ?? "";
      const rawEdits: unknown[] = Array.isArray(payload.edits) ? payload.edits : [];
      // A day with no activities is one asked to be left free (the server checks).
      const edits = rawEdits.filter((e): e is AnonEdit => !!e && Array.isArray((e as AnonEdit).activities));
      const tripLength: number | undefined = typeof payload.tripLength === "number" ? payload.tripLength : undefined;
      const changes = edits.length > 0 || tripLength !== undefined;
      const elsewhere: TripPlace[] = (Array.isArray(payload.elsewhere) ? payload.elsewhere : []).filter(
        (p: unknown): p is TripPlace =>
          !!p && typeof (p as TripPlace).name === "string" && typeof (p as TripPlace).country === "string",
      );
      const route: RouteStop[] = (Array.isArray(payload.route) ? payload.route : []).filter(
        (s: unknown): s is RouteStop =>
          !!s && typeof (s as RouteStop).name === "string" && typeof (s as RouteStop).country === "string" && typeof (s as RouteStop).days === "number",
      );
      // Prices follow the viewer's currency, so a currency request is applied here.
      if (typeof payload.currency === "string" && payload.currency) {
        setPreferredCurrency(payload.currency);
        capture("anon_assistant_currency_set", { destination, currency: payload.currency });
      }
      if (reply || changes) {
        // Applied at once when Undo is on offer: an edit that waits for a
        // tap often never lands, while its reply reads as if it had.
        const applyNow = changes && !!onUndoEdits;
        const undoId = applyNow ? onApplyEdits(edits, tripLength) || undefined : undefined;
        setMessages((m) => [
          ...m,
          {
            role: "assistant",
            text: reply,
            edits: changes ? edits : undefined,
            tripLength,
            ...(elsewhere.length > 0 ? { elsewhere } : {}),
            ...(route.length > 0 ? { route, routeNote: typeof payload.routeNote === "string" ? payload.routeNote : undefined } : {}),
            editState: changes ? (applyNow ? "applied" : "pending") : undefined,
            undoId,
          },
        ]);
        if (changes) {
          capture("anon_assistant_edit_proposed", {
            destination,
            day_number: edits[0]?.day_number,
            day_count: edits.length,
            trip_length: tripLength,
          });
          if (applyNow) {
            capture("anon_assistant_edit_applied", {
              destination,
              day_number: edits[0]?.day_number,
              day_count: edits.length,
              trip_length: tripLength,
              auto: true,
            });
          }
        }
      } else {
        setError(t("assistant.errorMsg"));
      }
    } catch {
      if (!asking.signal.aborted) {
        setError(t("assistant.errorMsg"));
        setInput(q);
      }
    } finally {
      setLoading(false);
    }
  };

  const panelRef = useRef<HTMLElement | null>(null);
  const askedId = useRef(asked?.id ?? null);
  useEffect(() => {
    if (!asked || asked.id === askedId.current) return;
    askedId.current = asked.id;
    panelRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    void ask(asked.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // Suggestions derived from THIS itinerary, falling back to the static chips.
  //
  // Generic chips ("Make day 1 more relaxed") read the same whatever was
  // generated, and the people who refine a plan are the ones who keep it, so
  // a chip earns the first tap by observing something about the plan on
  // screen. It falls back rather than inventing a flaw the plan doesn't have.
  // The bridge shows once the assistant has actually answered — that is the
  // moment of investment, whether or not the exchange produced an edit. It
  // stays hidden after the trip is persisted, because the parent then passes
  // neither onRequestSave nor a shareSlot.
  const {
    show: showBridge,
    mode: bridgeMode,
    source: bridgeSource,
  } = decideAssistantBridge({
    messages,
    canSave: !!onRequestSave,
    canShare: !!shareSlot,
  });

  // Report the bridge once per mode. Firing it where the edit is applied (as
  // the old code did) missed the Q&A-only half entirely, which is exactly the
  // population that was never asked.
  const bridgeShownRef = useRef<string | null>(null);
  useEffect(() => {
    if (!showBridge || bridgeShownRef.current === bridgeMode) return;
    bridgeShownRef.current = bridgeMode;
    capture("save_nudge_shown", { source: bridgeSource });
  }, [showBridge, bridgeMode, bridgeSource]);

  const lastApplied = messages.reduce((last, msg, idx) => (msg.editState === "applied" ? idx : last), -1);

  const derived = useMemo(
    () => deriveRefineSuggestions(days, 3, facts?.pace, { arrival: facts?.arrival, departure: facts?.departure }),
    [days, facts?.pace, facts?.arrival, facts?.departure]
  );
  const suggestions: { label: string; prompt: string; source: string }[] =
    derived.length > 0
      ? derived.map((d) => ({
          label: t(`assistant.dyn.${d.key}`, d.params),
          prompt: d.prompt,
          source: d.key,
        }))
      : ([1, 2, 3] as const).map((n) => ({
          label: t(`assistant.suggest${n}`),
          prompt: t(`assistant.suggest${n}`),
          source: `static${n}`,
        }));

  return (
    <section ref={panelRef} className={`rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-slate-50 shadow-sm ${compact ? "p-4" : "p-5"}`}>
      <div className="flex items-start gap-3">
        <div className={`h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-[var(--primary)]/10 text-[var(--primary-ink)] ${compact ? "hidden" : "flex"}`}>
          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 3v-3z"
            />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900">{t("assistant.title")}</h3>
          {!compact && <p className="text-sm text-slate-500">{t("assistant.note")}</p>}
        </div>
      </div>

      {messages.length > 0 && (
        <div
          ref={chatScrollRef}
          className="mt-4 max-h-[420px] space-y-3 overflow-y-auto pr-1"
        >
          {messages.map((m, i) => (
            <div key={i}>
              <div className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
                <div
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm ${
                    m.role === "user"
                      ? "bg-[var(--primary)] text-white"
                      : "border border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {m.text}
                </div>
              </div>

              {/* Other places for the whole trip: each button plans one anew, for the same dates. */}
              {m.elsewhere && m.elsewhere.length > 0 && onPlanElsewhere && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.elsewhere.map((p) => (
                    <button
                      key={placeLabel(p)}
                      type="button"
                      onClick={() => {
                        capture("anon_assistant_plan_elsewhere", { destination, place: placeLabel(p) });
                        onPlanElsewhere(placeLabel(p));
                      }}
                      className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
                    >
                      {t("assistant.planElsewhere", { place: p.name })}
                    </button>
                  ))}
                </div>
              )}

              {/* A new route for the whole trip: the button plans it anew, for the same dates or, asked for more days, ending later. */}
              {m.route && m.route.length > 0 && onPlanRoute && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      capture("anon_assistant_plan_route", { destination, route: routeLabel(m.route!), stops: m.route!.length, days: routeDays(m.route!) });
                      onPlanRoute(m.route!, m.routeNote);
                    }}
                    className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
                  >
                    {/* A route of another length than the trip ("add a week in X") plans other dates: its days, not "for these dates". */}
                    {routeDays(m.route) === days.length
                      ? t("assistant.planRoute", { route: routeLabel(m.route) })
                      : t("assistant.planRouteDays", { route: routeLabel(m.route), days: routeDays(m.route) })}
                  </button>
                </div>
              )}

              {/* Edit preview / confirm card: every day the reply changes */}
              {m.editState && (m.edits?.length || m.tripLength !== undefined) && (
                <div className="mt-2 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/5 p-3">
                  {m.edits && m.edits.length > 0 && (
                    <p className="text-sm font-semibold text-slate-900">
                      {m.editState === "applied"
                        ? m.edits.length === 1
                          ? t("assistant.updatedDay", { number: m.edits[0].day_number })
                          : t("assistant.updatedDays", { days: m.edits.map((e) => e.day_number).join(", ") })
                        : m.edits.length === 1
                          ? t("assistant.editPreview", { number: m.edits[0].day_number })
                          : t("assistant.editPreviewDays", { days: m.edits.map((e) => e.day_number).join(", ") })}
                    </p>
                  )}
                  {m.tripLength !== undefined && (
                    <p className="mt-0.5 text-sm font-medium text-slate-800">
                      {t("assistant.tripLength", { count: m.tripLength, date: endOfTrip(startDate, m.tripLength, locale) })}
                    </p>
                  )}
                  {(m.edits ?? []).map((e) => (
                    <div key={e.day_number} className="mt-2">
                      {(m.edits?.length ?? 0) > 1 && (
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {t("day.label", { number: e.day_number })}
                          {e.city ? ` · ${e.city}` : ""}
                        </p>
                      )}
                      {e.summary && <p className="mt-0.5 text-sm text-slate-600">{e.summary}</p>}
                      <ul className="mt-1 space-y-1">
                        {e.activities.map((a, j) => (
                          <li key={j} className="flex items-center gap-2 text-sm text-slate-700">
                            <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[var(--primary)]" />
                            {a.name}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  {m.editState === "pending" ? (
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const undoId = onApplyEdits(m.edits ?? [], m.tripLength) || undefined;
                          capture("anon_assistant_edit_applied", {
                            destination,
                            day_number: m.edits?.[0]?.day_number,
                            day_count: m.edits?.length ?? 0,
                            trip_length: m.tripLength,
                          });
                          patchMessage(i, { editState: "applied", undoId, undoGone: false });
                        }}
                        className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-[var(--primary-light)]"
                      >
                        {t("assistant.apply")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          capture("anon_assistant_edit_discarded", {
                            destination,
                            day_number: m.edits?.[0]?.day_number,
                            day_count: m.edits?.length ?? 0,
                          });
                          setEditState(i, "discarded");
                        }}
                        className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100"
                      >
                        {t("assistant.discard")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <p
                          className={`text-sm font-medium ${
                            m.editState === "applied" ? "text-emerald-700" : "text-slate-500"
                          }`}
                        >
                          {m.editState === "applied"
                            ? `✓ ${t("assistant.applied")}`
                            : t("assistant.discard")}
                        </p>
                        {/* Undo on the newest applied edit only: undoing an older
                            one would also take back everything after it. */}
                        {m.editState === "applied" && onUndoEdits && m.undoId && i === lastApplied && (
                          <button
                            type="button"
                            onClick={() => {
                              if (m.undoId && onUndoEdits(m.undoId)) {
                                capture("anon_assistant_edit_undone", {
                                  destination,
                                  day_number: m.edits?.[0]?.day_number,
                                  day_count: m.edits?.length ?? 0,
                                  via: "button",
                                });
                                patchMessage(i, { editState: "pending", undoId: undefined });
                              } else {
                                patchMessage(i, { undoId: undefined, undoGone: true });
                              }
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                          >
                            {t("assistant.undo")}
                          </button>
                        )}
                      </div>
                      {m.undoGone && <p className="mt-1 text-xs text-slate-500">{t("assistant.undoGone")}</p>}
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
          {loading && (
            <div className="flex justify-start">
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-500">
                {t("assistant.thinking")}
              </div>
            </div>
          )}

          {/* One bridge, below the whole conversation, for BOTH halves.
              It used to live inside the edit card and fire only on
              editState === "applied", so a session that just ASKED questions
              was never offered anything at all.
              The share slot comes first deliberately — a link is a deliverable
              they can keep with no account, and #93's keep-it nudge rides on
              it; the save ask is the secondary path, not the only one. */}
          {showBridge && (
            <div
              className="mt-1 rounded-xl border border-[var(--primary)]/20 bg-[var(--background-warm)] p-3"
              data-assistant-bridge
              data-bridge-mode={bridgeMode}
            >
              <p className="text-xs text-slate-600">
                {bridgeMode === "edit_applied"
                  ? t("assistant.keepEditsPrompt")
                  : t("assistant.keepPlanPrompt")}
              </p>
              {shareSlot && <div className="mt-2">{shareSlot}</div>}
              {onRequestSave && (
                <button
                  type="button"
                  onClick={() => {
                    capture("save_nudge_action", { source: bridgeSource, action: "save_click" });
                    onRequestSave();
                  }}
                  className="mt-2 rounded-lg bg-[var(--secondary-ink)] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--secondary-ink)]/90"
                >
                  {bridgeMode === "edit_applied"
                    ? t("assistant.keepEditsButton")
                    : t("assistant.keepPlanButton")}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {messages.length === 0 && (
        // On a phone the ideas keep to one row that scrolls sideways.
        <div className={compact ? "-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" : "mt-4 flex flex-wrap gap-2"}>
          {suggestions.map((s) => (
            <button
              key={s.source}
              type="button"
              onClick={() => {
                // `source` distinguishes derived chips from the static
                // fallback, so the funnel can tell whether specificity is what
                // earned the tap — the whole point of the change.
                void captureRefineSuggestionClicked({ source: s.source, derived: derived.length > 0 });
                ask(s.prompt);
              }}
              disabled={loading}
              className={`rounded-full border border-slate-200 bg-white text-sm text-slate-600 transition-colors hover:border-[var(--primary)] hover:text-[var(--primary-ink)] disabled:opacity-50 ${compact ? "min-h-[44px] flex-shrink-0 whitespace-nowrap px-4" : "px-3 py-1.5"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className={`flex items-center gap-2 ${compact ? "mt-3" : "mt-4"}`}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label={t("assistant.placeholder")}
          placeholder={t("assistant.placeholder")}
          maxLength={1500}
          className="min-w-0 flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm text-slate-900 focus:border-[var(--primary)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="flex-shrink-0 rounded-xl bg-[var(--primary)] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--primary-light)] disabled:opacity-50"
        >
          {t("assistant.ask")}
        </button>
      </form>
    </section>
  );
}

/** The trip's last day for a new length, in the reader's format ("14 Nov"). */
function endOfTrip(startDate: string | undefined, days: number, locale: string): string {
  if (!startDate) return "";
  const d = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + days - 1);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}
