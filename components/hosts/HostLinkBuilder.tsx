"use client";

import { useEffect, useId, useRef, useState } from "react";
import { capture } from "@/lib/posthog";
import HostCard, { type HostCardLabels } from "@/components/hosts/HostCard";
import HostPinField, { type HostPin, type HostPinLabels } from "@/components/hosts/HostPinField";
import { HOST_KEY, hostTag, makeHostKey } from "@/lib/hosts/host-key";
import {
  HOST_AREA_MAX,
  HOST_CITY_MAX,
  HOST_PLACE_MAX,
  HOST_TIPS_MAX,
  HOST_TIP_MAX,
  cleanGuestLink,
  guestPath,
  hostWords,
} from "@/lib/hosts/guest-link";

/** The builder's words, in the page's language: the page reads them, so this needs no catalog of its own. */
export interface HostLinkLabels extends HostCardLabels, HostPinLabels {
  title: string;
  place: string;
  placePlaceholder: string;
  area: string;
  areaHint: string;
  areaPlaceholder: string;
  city: string;
  cityPlaceholder: string;
  optional: string;
  tips: string;
  tipsHint: string;
  /** "Place {n}", for the nth box. */
  tipLabel: string;
  tipExamples: string[];
  addTip: string;
  needed: string;
  notPlain: string;
  linkLabel: string;
  copyLink: string;
  copied: string;
  preview: string;
  messageLabel: string;
  /** With {city}, {place} and {link} where each goes. */
  message: string;
  messageNoTips: string;
  copyMessage: string;
  statsLabel: string;
  statsHint: string;
  copyStats: string;
  shareWhatsApp: string;
  shareEmail: string;
}

const BOXES_AT_FIRST = 3;
const COPIED_FOR_MS = 2000;

const FIELD =
  "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20";
const LABEL = "mb-1.5 block text-sm font-medium text-slate-800";
const SHARE =
  "inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-900 hover:border-slate-400";
const COPY =
  "inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--primary)] px-5 text-sm font-semibold text-white hover:opacity-90";

/** The message with the host's own words in it; a name with a "$" in it stays as written. */
export function messageFor(template: string, words: { city: string; place: string; link: string }): string {
  return template
    .replace("{city}", () => words.city)
    .replace("{place}", () => words.place)
    .replace("{link}", () => words.link);
}

/**
 * Where a host makes the link they give their guests: their place, where it
 * is and the places they always recommend. The link appears as they type, with
 * a message to paste beside it; nothing is sent anywhere to make it.
 */
export default function HostLinkBuilder({ labels }: { labels: HostLinkLabels }) {
  const id = useId();
  const [place, setPlace] = useState("");
  const [area, setArea] = useState("");
  const [city, setCity] = useState("");
  // Found near the city as it was typed: a different city takes it away rather than send guests to the old one.
  const [pin, setPin] = useState<HostPin | null>(null);
  const [tips, setTips] = useState<string[]>(() => Array.from({ length: BOXES_AT_FIRST }, () => ""));
  const [copied, setCopied] = useState<"link" | "message" | "stats" | null>(null);
  const linkBox = useRef<HTMLInputElement>(null);
  const messageBox = useRef<HTMLTextAreaElement>(null);
  const statsBox = useRef<HTMLInputElement>(null);
  const [keyed, setKeyed] = useState<{ base: string; key: string; tag: string } | null>(null);

  const link = cleanGuestLink({ place, area, city, tips, pin: pin ?? undefined });
  // Only once there is a link, which is after someone typed: never while the page is first drawn.
  const base = link ? guestPath(link) : "";
  // The link's tag and the host's key, made in this browser and kept here per link: rebuilding the same link
  // keeps the same count. Until the tag is ready (a moment), the link goes without it.
  useEffect(() => {
    if (!base) return;
    let current = true;
    const stored = (() => {
      try {
        const key = window.localStorage.getItem(`mt-host-key:${base}`);
        return key && HOST_KEY.test(key) ? key : null;
      } catch {
        return null;
      }
    })();
    const key = stored ?? makeHostKey();
    if (!stored) {
      try {
        window.localStorage.setItem(`mt-host-key:${base}`, key);
      } catch {
        // A browser that keeps nothing still gets a key for this visit.
      }
    }
    void hostTag(key).then((tag) => {
      if (current) setKeyed({ base, key, tag });
    });
    return () => {
      current = false;
    };
  }, [base]);
  const tagged = keyed?.base === base ? keyed : null;
  const url = link ? `${window.location.origin}${base}${tagged ? `&h=${tagged.tag}` : ""}` : "";
  const statsUrl = tagged ? `${window.location.origin}/for-hosts/stats?k=${tagged.key}` : "";
  const message = link ? messageFor(link.tips.length > 0 ? labels.message : labels.messageNoTips, { city: link.city, place: link.place, link: url }) : "";

  // Words that were typed and can't go in a link: said once, under the form.
  const refused = [
    [place, HOST_PLACE_MAX] as const,
    [area, HOST_AREA_MAX] as const,
    [city, HOST_CITY_MAX] as const,
    ...tips.map((tip) => [tip, HOST_TIP_MAX] as const),
  ].some(([words, max]) => words.trim() !== "" && hostWords(words, max) === "");

  const copy = async (what: "link" | "message" | "stats", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied((now) => (now === what ? null : now)), COPIED_FOR_MS);
    } catch {
      // No clipboard here (an old browser, a page inside another): the words are selected to copy by hand.
      (what === "link" ? linkBox.current : what === "stats" ? statsBox.current : messageBox.current)?.select();
    }
    void capture("host_link_copied", { what, places: link?.tips.length ?? 0, has_area: Boolean(link?.area), pinned: Boolean(link?.pin) });
  };

  // Sent from the host's own WhatsApp or email: counted by the way it went, never with their words.
  const shared = (channel: "whatsapp" | "email") =>
    void capture("host_link_shared", { channel, places: link?.tips.length ?? 0, has_area: Boolean(link?.area), pinned: Boolean(link?.pin) });

  // Whether hosts pin their place, and whether the first place found is usually theirs: never where it is.
  const pinned = (next: HostPin | null, rank?: number, results?: number) => {
    setPin(next);
    if (next) void capture("host_place_pinned", { rank, results });
  };
  const subject = link ? labels.cardTitle.replace("{city}", () => link.city) : "";

  const setTip = (at: number, words: string) => setTips((all) => all.map((tip, i) => (i === at ? words : tip)));

  return (
    <div className="grid gap-8 lg:grid-cols-2 lg:gap-10">
      <form className="space-y-5" onSubmit={(event) => event.preventDefault()} noValidate>
        <h2 className="text-2xl font-semibold text-slate-900">{labels.title}</h2>

        <div>
          <label htmlFor={`${id}-place`} className={LABEL}>
            {labels.place}
          </label>
          <input
            id={`${id}-place`}
            type="text"
            value={place}
            maxLength={HOST_PLACE_MAX}
            placeholder={labels.placePlaceholder}
            autoComplete="organization"
            onChange={(event) => setPlace(event.target.value)}
            className={FIELD}
          />
        </div>

        <div>
          <label htmlFor={`${id}-city`} className={LABEL}>
            {labels.city}
          </label>
          <input
            id={`${id}-city`}
            type="text"
            value={city}
            maxLength={HOST_CITY_MAX}
            placeholder={labels.cityPlaceholder}
            autoComplete="address-level2"
            onChange={(event) => {
              setCity(event.target.value);
              setPin(null);
            }}
            className={FIELD}
          />
        </div>

        <div>
          <label htmlFor={`${id}-area`} className={LABEL}>
            {labels.area} <span className="font-normal text-slate-600">{labels.optional}</span>
          </label>
          <input
            id={`${id}-area`}
            type="text"
            value={area}
            maxLength={HOST_AREA_MAX}
            placeholder={labels.areaPlaceholder}
            autoComplete="off"
            aria-describedby={`${id}-area-hint`}
            onChange={(event) => setArea(event.target.value)}
            className={FIELD}
          />
          <p id={`${id}-area-hint`} className="mt-1.5 text-sm text-slate-600">
            {labels.areaHint}
          </p>
        </div>

        {hostWords(city, HOST_CITY_MAX) && <HostPinField city={city} pin={pin} onPin={pinned} labels={labels} />}

        <fieldset>
          <legend className={LABEL}>
            {labels.tips} <span className="font-normal text-slate-600">{labels.optional}</span>
          </legend>
          <p className="mb-2 text-sm text-slate-600">{labels.tipsHint}</p>
          <div className="space-y-2">
            {tips.map((tip, i) => (
              <input
                // The boxes only grow, so a box's place in the list is its identity.
                key={i}
                type="text"
                value={tip}
                maxLength={HOST_TIP_MAX}
                placeholder={labels.tipExamples[i] ?? ""}
                aria-label={labels.tipLabel.replace("{n}", String(i + 1))}
                autoComplete="off"
                onChange={(event) => setTip(i, event.target.value)}
                className={FIELD}
              />
            ))}
          </div>
          {tips.length < HOST_TIPS_MAX && (
            <button
              type="button"
              onClick={() => setTips((all) => [...all, ""])}
              className="mt-2 inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--foreground)] underline decoration-[var(--primary)] underline-offset-2 hover:decoration-2"
            >
              {labels.addTip}
            </button>
          )}
        </fieldset>

        {refused && (
          <p role="alert" className="text-sm text-amber-800">
            {labels.notPlain}
          </p>
        )}
      </form>

      <div className="rounded-3xl bg-[var(--background-warm)] p-6 sm:p-8">
        {/* Said aloud once, for someone who can't see the button's words change. */}
        <span role="status" className="sr-only">
          {copied ? labels.copied : ""}
        </span>
        {link ? (
          <div className="space-y-6">
            <div>
              <label htmlFor={`${id}-link`} className={LABEL}>
                {labels.linkLabel}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id={`${id}-link`}
                  ref={linkBox}
                  type="text"
                  readOnly
                  value={url}
                  onFocus={(event) => event.target.select()}
                  className={`${FIELD} min-w-0 text-sm`}
                />
                <button type="button" onClick={() => void copy("link", url)} className={COPY}>
                  {copied === "link" ? labels.copied : labels.copyLink}
                </button>
              </div>
              <a
                href={url}
                target="_blank"
                rel="noopener"
                className="mt-1 inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--foreground)] underline decoration-[var(--primary)] underline-offset-2 hover:decoration-2"
              >
                {labels.preview}
              </a>
            </div>

            {statsUrl && (
              <div>
                <label htmlFor={`${id}-stats`} className={LABEL}>
                  {labels.statsLabel}
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id={`${id}-stats`}
                    ref={statsBox}
                    type="text"
                    readOnly
                    value={statsUrl}
                    onFocus={(event) => event.target.select()}
                    className={`${FIELD} min-w-0 text-sm`}
                  />
                  <button type="button" onClick={() => void copy("stats", statsUrl)} className={SHARE}>
                    {copied === "stats" ? labels.copied : labels.copyStats}
                  </button>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{labels.statsHint}</p>
              </div>
            )}

            <div>
              <label htmlFor={`${id}-message`} className={LABEL}>
                {labels.messageLabel}
              </label>
              <textarea
                id={`${id}-message`}
                ref={messageBox}
                readOnly
                rows={6}
                value={message}
                onFocus={(event) => event.target.select()}
                className={`${FIELD} resize-none text-sm leading-relaxed`}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copy("message", message)} className={COPY}>
                  {copied === "message" ? labels.copied : labels.copyMessage}
                </button>
                <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener" onClick={() => shared("whatsapp")} className={SHARE}>
                  {labels.shareWhatsApp}
                </a>
                <a href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`} onClick={() => shared("email")} className={SHARE}>
                  {labels.shareEmail}
                </a>
              </div>
            </div>

            <HostCard url={url} place={link.place} city={link.city} places={link.tips.length} hasArea={Boolean(link.area)} labels={labels} />
          </div>
        ) : (
          <p className="text-slate-700">{labels.needed}</p>
        )}
      </div>
    </div>
  );
}
