"use client";

import { useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/routing";
import { keptPlansServerSnapshot, keptPlansSnapshot, subscribeKeptPlans } from "@/lib/plans/kept-plans-client";
import { capture } from "@/lib/posthog/events";

/**
 * Homepage hero destination input. Puts the first real action on screen one:
 * the visitor types where they want to go and lands in the wizard with the
 * destination already prefilled (via ?destination=). Collapses
 * "click CTA → load wizard → find field → type" into "type → go".
 *
 * The wizard resolves the param on mount (NewTripWizard prefill effect,
 * ~line 470), so no server round-trip is needed to carry the value across.
 * Funnel audit Rank 7 / fd-01. Submitting empty still goes to the wizard.
 *
 * The one-tap starter chips give a ZERO-typing path for visitors who hit a
 * blank field and stall (cold-start paralysis) — each chip does exactly what
 * typing the destination + submitting does, so it lifts the homepage→wizard
 * entry rate without adding a decision.
 *
 * A browser that kept a plan (lib/plans/kept-plans-client.ts) gets it in the
 * starters' place instead, "Open your Lisbon plan (May 12 – May 15)", which
 * opens it in the wizard by its link (#plan=): people who come back after a
 * first plan land here too, where nothing said their plan was kept. The
 * server draws the starters (the list is the browser's), and on a phone they
 * take two lines, so they stay in the layout unseen and the button sits over
 * them: nothing below moves when it swaps in. Its words are the browser's too
 * (common.keptPlan), not the page's: the page the server sends is the same.
 */
export default function HeroTripInput({
  placeholder,
  cta,
  startersLabel,
  starters = [],
}: {
  placeholder: string;
  cta: string;
  startersLabel?: string;
  starters?: string[];
}) {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations("common.keptPlan");
  const [value, setValue] = useState("");
  const latest = useSyncExternalStore(subscribeKeptPlans, keptPlansSnapshot, keptPlansServerSnapshot)[0];
  const fmt = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  // "Open your {place} plan ({dates})". Where the words are missing, the starters stay.
  const keptLabel =
    latest && t.has("open")
      ? t("open", {
          place: latest.destination.split(",")[0],
          dates: `${fmt.format(new Date(`${latest.startDate}T00:00:00Z`))} – ${fmt.format(new Date(`${latest.endDate}T00:00:00Z`))}`,
        })
      : null;

  const kept = latest && keptLabel ? { label: keptLabel, token: latest.token } : null;

  // Carry a destination into the wizard with it prefilled. Empty → plain wizard.
  const go = (dest: string) => {
    const v = dest.trim();
    router.push(v ? `/trips/new?destination=${encodeURIComponent(v)}` : "/trips/new");
  };

  // The kept plan's button, placed by its caller: over the unseen starters, or in a row of its own.
  const keptButton = (place: string) =>
    kept && (
      <button
        type="button"
        onClick={() => {
          void capture("home_kept_plan_opened");
          router.push(`/trips/new#plan=${kept.token}`);
        }}
        className={`${place} inline-flex min-h-[44px] max-w-full items-center justify-center rounded-full bg-[var(--accent)] px-5 py-2 text-center text-sm font-semibold text-slate-900 transition-colors hover:bg-[var(--accent)]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900`}
      >
        {kept.label}
      </button>
    );

  return (
    <div className="w-full">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(value);
        }}
        className="flex w-full flex-col gap-3 sm:flex-row"
      >
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          maxLength={120}
          className="min-w-0 flex-1 rounded-xl border-2 border-gray-200 bg-white px-5 py-4 text-base text-[var(--foreground)] shadow-sm placeholder:text-[var(--foreground-muted)] focus:border-[var(--primary)] focus:outline-none"
        />
        <button
          type="submit"
          className="group flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[var(--primary)] px-8 py-4 font-semibold text-white transition-all hover:bg-[var(--primary)]/90"
        >
          <span>{cta}</span>
          <svg
            className="h-5 w-5 transition-transform group-hover:translate-x-1"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
          </svg>
        </button>
      </form>

      {starters.length > 0 ? (
        <div className={`mt-3 flex flex-wrap items-center justify-center gap-2 lg:justify-start${kept ? " invisible relative" : ""}`}>
          {keptButton("visible absolute inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 lg:mx-0")}
          {startersLabel && (
            <span className="text-sm text-[var(--foreground-muted)]">{startersLabel}</span>
          )}
          {starters.map((dest) => (
            <button
              key={dest}
              type="button"
              onClick={() => go(dest)}
              // These rendered at 61x30 / 55x30 / 48x30 — under the 44px touch
              // target both iOS (44pt) and Android (48dp) ask for, on the first
              // control most mobile visitors meet. Width already cleared 44px
              // (smallest was "Bali" at 48); only height was short. min-h plus
              // inline-flex rather than more py- so the target holds if the
              // font or line-height changes. px-4 keeps the pill proportion
              // sane now that it is 44px tall.
              className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-gray-200 bg-white px-4 text-sm text-[var(--foreground)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary-ink)]"
            >
              {dest}
            </button>
          ))}
        </div>
      ) : (
        kept && <div className="mt-3 flex justify-center lg:justify-start">{keptButton("")}</div>
      )}
    </div>
  );
}
