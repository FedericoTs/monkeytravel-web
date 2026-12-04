"use client";

import { useState, useMemo } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/lib/i18n/routing";
import ExternalLinkButton from "@/components/tools/ExternalLinkButton";
import DateRangePicker from "@/components/ui/DateRangePicker";
import {
  buildAmazonSearchUrl,
  shouldShowAmazonLink,
} from "@/lib/affiliates/amazon";
import { Spinner } from "@/components/ui/Spinner";
import { isModelOutageResponse } from "@/lib/ai/model-outage";
import { formatDateRange } from "@/lib/datetime";
import { packingListText, type PackingListExport } from "@/lib/export/packing-list";

interface PackingItem {
  name: string;
  note?: string;
  essential?: boolean;
}

interface PackingCategory {
  id:
    | "documents"
    | "clothing"
    | "toiletries"
    | "electronics"
    | "activity_gear"
    | "health"
    | "misc";
  /**
   * Localized display label, populated by the API. Falls back to a
   * client-side translation lookup if the server didn't send one
   * (older cached responses, error paths).
   */
  label?: string;
  items: PackingItem[];
}

interface PackingListResult {
  categories: PackingCategory[];
  contextNote: string;
}

const STYLE_OPTIONS = [
  { value: "city", emoji: "🏙️" },
  { value: "beach", emoji: "🏖️" },
  { value: "adventure", emoji: "🏔️" },
  { value: "business", emoji: "💼" },
  { value: "wellness", emoji: "🧘" },
  { value: "mixed", emoji: "✨" },
] as const;

const ACTIVITY_OPTIONS = [
  "hiking",
  "swimming",
  "fine_dining",
  "nightlife",
  "skiing",
  "diving",
  "yoga",
  "photography",
  "museums",
  "shopping",
  "religious_sites",
  "kids",
] as const;

const CATEGORY_ICONS: Record<PackingCategory["id"], string> = {
  documents: "📄",
  clothing: "👕",
  toiletries: "🧴",
  electronics: "🔌",
  activity_gear: "🎒",
  health: "💊",
  misc: "📦",
};

interface Props {
  locale: string;
}

export default function PackingListClient({ locale }: Props) {
  const t = useTranslations("tools.packingList");

  // Today in local timezone — DateRangePicker also formats in local TZ
  // to avoid UTC off-by-one (matches the same fix shipped in the wizard
  // DateRangePicker, see formatDate in DateRangePicker.tsx).
  const todayIso = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }, []);

  const [destination, setDestination] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [travelStyle, setTravelStyle] =
    useState<(typeof STYLE_OPTIONS)[number]["value"]>("city");
  const [activities, setActivities] = useState<string[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PackingListResult | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const [pdfState, setPdfState] = useState<"idle" | "making" | "failed">("idle");

  const canSubmit =
    !!destination.trim() &&
    !!startDate &&
    !!endDate &&
    new Date(endDate) >= new Date(startDate) &&
    !loading;

  const toggleActivity = (a: string) => {
    setActivities((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  };

  const itemKey = (catId: string, idx: number) => `${catId}-${idx}`;

  const allItemKeys = useMemo(() => {
    if (!result) return [] as string[];
    return result.categories.flatMap((c) =>
      c.items.map((_, idx) => itemKey(c.id, idx))
    );
  }, [result]);

  const handleGenerate = async () => {
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setChecked(new Set());

    try {
      const res = await fetch("/api/tools/packing-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          destination: destination.trim(),
          startDate,
          endDate,
          travelStyle,
          activities,
          locale,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 429) {
          setError(t("rateLimitMessage"));
        } else if (res.status === 503 || isModelOutageResponse(json)) {
          setError(t("errorModelOutage"));
        } else {
          setError(json?.error || t("errorTitle"));
        }
        setLoading(false);
        return;
      }
      setResult(json.list);
    } catch {
      setError(t("errorTitle"));
    } finally {
      setLoading(false);
    }
  };

  // Best-effort: nothing is sent when PostHog isn't loaded.
  const track = (event: string, props: Record<string, unknown>) => {
    if (typeof window === "undefined") return;
    (window as unknown as { posthog?: { capture: (e: string, p: Record<string, unknown>) => void } }).posthog?.capture(event, props);
  };

  // The list as it leaves the page, the same in the PDF and in the share.
  const exportable = (): PackingListExport | null => {
    if (!result) return null;
    const page = typeof window === "undefined" ? "" : `${window.location.origin}${window.location.pathname}`;
    return {
      place: destination.trim(),
      title: t("resultTitle", { destination: destination.trim() }),
      titleWithoutPlace: t("pdfTitleWithoutPlace"),
      dates: formatDateRange(startDate, endDate, locale),
      note: result.contextNote ? { label: t("contextNoteLabel"), text: result.contextNote } : undefined,
      categories: result.categories.map((cat) => ({
        label: cat.label || t(`categories.${cat.id}`),
        items: cat.items,
      })),
      essentialLabel: t("essentialBadge"),
      footer: t("makeYourOwn", { url: page }),
    };
  };

  // Made here in the browser and saved at once: no address asked, nothing to wait for.
  const handleDownload = async () => {
    const list = exportable();
    if (!list) return;
    setPdfState("making");
    try {
      const { packingListPdf, packingListFileName } = await import("@/lib/export/packing-list-pdf");
      packingListPdf(list).save(packingListFileName(t("pdfFileStem"), list.place));
      setPdfState("idle");
      track("tools_packing_list_pdf", { destination: list.place, style: travelStyle });
    } catch {
      setPdfState("failed");
    }
  };

  // The list itself goes out, as text: the page's address alone opens an empty form.
  const handleShare = async () => {
    const list = exportable();
    if (!list || typeof navigator === "undefined") return;
    const text = packingListText(list);
    if (navigator.share) {
      try {
        await navigator.share({ title: list.title, text });
        track("tools_packing_list_share", { how: "share" });
      } catch {
        // user cancelled — fine
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      track("tools_packing_list_share", { how: "copy" });
      alert(t("shareCopied"));
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-8">
      {/* Form */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="space-y-5">
          <div>
            <label htmlFor="packing-destination" className="block text-sm font-medium text-slate-700 mb-2">
              {t("destinationLabel")}
            </label>
            <input
              id="packing-destination"
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder={t("destinationPlaceholder")}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20 outline-none text-base"
              maxLength={100}
            />
          </div>

          {/*
            Custom DateRangePicker (re-used from the wizard) replaces the
            native <input type="date">. The native input renders its own
            placeholder using the user's *OS/browser locale*, not the
            page locale — so an en-US user on macOS-IT sees "gg/mm/aaaa"
            on /en/tools/packing-list. The custom picker formats labels
            via next-intl's active locale so the placeholder always
            matches the page language. Bonus: matches the visual style
            of the rest of the app, supports keyboard nav, and uses the
            same local-TZ formatter (no UTC off-by-one).
          */}
          <DateRangePicker
            startDate={startDate}
            endDate={endDate}
            onStartDateChange={setStartDate}
            onEndDateChange={setEndDate}
            minDate={todayIso}
            maxDays={30}
          />
          {/*
            The custom picker covers a11y labels via the wizard
            translations (trips.wizard.datePicker.*), which are already
            translated to it/es. Keep the packing-list-specific labels
            available in tools.json for any future surface, but the UI
            no longer renders them here — DateRangePicker provides its
            own Check-in / Check-out captions on the chip.
          */}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">
              {t("styleLabel")}
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {STYLE_OPTIONS.map((opt) => {
                const selected = travelStyle === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTravelStyle(opt.value)}
                    className={`flex flex-col items-center gap-1 py-3 rounded-xl border-2 text-xs font-medium transition-all ${
                      selected
                        ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    <span className="text-xl">{opt.emoji}</span>
                    {t(`styles.${opt.value}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">
              {t("activitiesLabel")}
            </label>
            <div className="flex flex-wrap gap-2">
              {ACTIVITY_OPTIONS.map((a) => {
                const selected = activities.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleActivity(a)}
                    className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                      selected
                        ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    {t(`activities.${a}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={!canSubmit}
            className="w-full bg-[var(--primary)] text-white py-3.5 rounded-xl font-semibold text-base hover:bg-[var(--primary)]/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Spinner className="w-5 h-5" />
                {t("generating")}
              </>
            ) : (
              <>✨ {t("generate")}</>
            )}
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          <strong className="block mb-1">{t("errorTitle")}</strong>
          {error}
          <button
            onClick={handleGenerate}
            className="block mt-3 text-rose-700 underline font-medium"
          >
            {t("errorRetry")}
          </button>
        </div>
      )}

      {/* Result */}
      {result && (
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-2xl font-bold text-slate-900">
              {t("resultTitle", { destination })}
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  checked.size === allItemKeys.length
                    ? setChecked(new Set())
                    : setChecked(new Set(allItemKeys))
                }
                className="text-sm text-slate-600 hover:text-slate-900 underline"
              >
                {checked.size === allItemKeys.length
                  ? t("uncheckAll")
                  : t("checkAll")}
              </button>
              <button
                type="button"
                onClick={handleShare}
                className="text-sm text-[var(--foreground)] underline decoration-[var(--primary)] underline-offset-2 hover:decoration-2"
              >
                {t("shareCta")}
              </button>
            </div>
          </div>

          {/*
            Model-generated prose. It used to render raw, in the app's amber
            WARNING token, with no label and no source — the most authoritative
            framing available, applied to the least verified content on the
            page. The same field family (trip_meta.weather_note) contradicts
            itself across trips, so it is labelled rather than presented as
            the app speaking.
          */}
          {result.contextNote && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {t("contextNoteLabel")}
              </p>
              <p className="mt-1 text-sm text-slate-700">{result.contextNote}</p>
            </div>
          )}

          <div className="space-y-4">
            {result.categories.map((cat) => (
              <details
                key={cat.id}
                open
                className="rounded-xl border border-slate-200 bg-white overflow-hidden"
              >
                <summary className="flex items-center justify-between gap-3 px-5 py-4 cursor-pointer hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{CATEGORY_ICONS[cat.id]}</span>
                    <h3 className="font-semibold text-slate-900">
                      {/*
                        Prefer the server-localized label so the API is
                        the single source of truth (PDF generator, email
                        export, embed widgets all see the same string).
                        Fall back to the client lookup for backward
                        compatibility with any cached pre-fix response.
                      */}
                      {cat.label || t(`categories.${cat.id}`)}
                    </h3>
                    <span className="text-xs text-slate-500">
                      {cat.items.length}
                    </span>
                  </div>
                </summary>
                <ul className="border-t border-slate-100 divide-y divide-slate-100">
                  {cat.items.map((item, idx) => {
                    const key = itemKey(cat.id, idx);
                    const isChecked = checked.has(key);
                    // Day-6 P3: Amazon affiliate link gating. The
                    // allowlist filters out non-Amazon categories
                    // (documents, activity_gear) and the name-level
                    // denylist catches passport/visa/boarding pass
                    // items that the AI may have miscategorised.
                    const showAmazon =
                      !isChecked && shouldShowAmazonLink(cat.id, item.name);
                    const amazonUrl = showAmazon
                      ? buildAmazonSearchUrl(item.name)
                      : null;
                    return (
                      <li
                        key={key}
                        className={`flex items-start gap-3 px-5 py-3 transition-colors ${
                          isChecked ? "bg-slate-50" : "hover:bg-slate-50"
                        }`}
                      >
                        <input
                          aria-label={item.name}
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {
                            setChecked((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            });
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[var(--primary-ink)] focus:ring-[var(--primary)]/30"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-sm font-medium ${
                                isChecked
                                  ? "line-through text-slate-500"
                                  : "text-slate-900"
                              }`}
                            >
                              {item.name}
                            </span>
                            {item.essential && (
                              <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                {t("essentialBadge")}
                              </span>
                            )}
                            {amazonUrl && (
                              <ExternalLinkButton
                                href={amazonUrl}
                                rel="noopener sponsored nofollow"
                                ariaLabel={t("buyOnAmazonAria", {
                                  item: item.name,
                                })}
                                className="text-[11px] font-medium text-amber-700 hover:text-amber-900 hover:underline whitespace-nowrap"
                                captureEvent="tools_packing_list_amazon_click"
                                captureProps={{
                                  category: cat.id,
                                  item: item.name,
                                  locale,
                                  destination,
                                  partner: "amazon",
                                }}
                              >
                                🛒 {t("buyOnAmazon")}
                              </ExternalLinkButton>
                            )}
                          </div>
                          {item.note && (
                            <p
                              className={`text-xs mt-0.5 ${
                                isChecked ? "text-slate-500" : "text-slate-500"
                              }`}
                            >
                              {item.note}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </details>
            ))}
          </div>

          {/* The list leaves the page: a PDF made here, or the list as text through the share sheet. */}
          <div className="rounded-2xl bg-gradient-to-br from-[var(--primary)]/5 to-[var(--accent)]/10 border border-[var(--primary)]/20 p-6 sm:p-8">
            <h3 className="text-lg sm:text-xl font-semibold text-slate-900 mb-3">
              {t("keepTitle")}
            </h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={pdfState === "making"}
                className="bg-slate-900 text-white px-5 py-2.5 rounded-xl font-medium hover:bg-slate-800 transition-colors disabled:opacity-50"
              >
                {pdfState === "making" ? t("pdfMaking") : t("pdfDownload")}
              </button>
              <button
                type="button"
                onClick={handleShare}
                className="bg-white border border-slate-300 text-slate-900 px-5 py-2.5 rounded-xl font-medium hover:bg-slate-50 transition-colors"
              >
                {t("shareCta")}
              </button>
            </div>
            {pdfState === "failed" && (
              <p className="text-rose-700 text-sm mt-2">{t("pdfFailed")}</p>
            )}
          </div>

          {/* Funnel CTA → wizard */}
          <Link
            href={`/trips/new?destination=${encodeURIComponent(destination)}`}
            className="block text-center bg-[var(--accent)] text-slate-900 px-6 py-4 rounded-xl font-semibold hover:bg-[var(--accent)]/90 transition-colors"
          >
            {t("planTripCta")}
          </Link>
        </div>
      )}
    </div>
  );
}
