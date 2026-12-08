"use client";

import { useEffect, useRef, useState } from "react";
import { capture } from "@/lib/posthog";
import { POSTER_PRINT_CSS, printCard } from "@/lib/hosts/print-card";

/** The card's words, in the page's language. */
export interface HostCardLabels {
  cardLabel: string;
  cardHint: string;
  /** With {city}. */
  cardTitle: string;
  /** With {place}. */
  cardBody: string;
  printCard: string;
  printPoster: string;
  downloadCode: string;
  codeAlt: string;
}

type Code = { modules: boolean[][]; path: string; side: number };

/** Pixels a module in the saved picture: a code of 73 modules makes a picture about 1,300 pixels wide. */
const SAVED_SCALE = 16;

const PRIMARY =
  "inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--primary)] px-5 text-sm font-semibold text-white hover:opacity-90";
const SECONDARY =
  "inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-900 hover:border-slate-400";

/** The words with the host's own in them; a name with a "$" in it stays as written. */
function filled(template: string, name: "city" | "place", words: string): string {
  return template.replace(`{${name}}`, () => words);
}

/**
 * A card guests scan to open the host's link: for the fridge or the welcome book, or saved as a picture for the host's
 * own guide. The QR library loads only once a host has a link, never with the page.
 */
export default function HostCard({ url, place, city, places, hasArea, labels }: {
  url: string;
  place: string;
  city: string;
  /** How many places the host recommends, for the count of cards made. */
  places: number;
  hasArea: boolean;
  labels: HostCardLabels;
}) {
  const [code, setCode] = useState<Code | null>(null);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    void import("@/lib/hosts/qr-code").then(({ qrModules, qrPath, qrSide }) => {
      if (!current) return;
      const modules = qrModules(url);
      setCode({ modules, path: qrPath(modules), side: qrSide(modules) });
    });
    return () => {
      current = false;
    };
  }, [url]);

  const print = (format: "card" | "poster") => {
    if (!card.current || !code) return;
    printCard(card.current, document, undefined, format === "poster" ? POSTER_PRINT_CSS : undefined);
    void capture("host_card_printed", { format, places, has_area: hasArea });
  };

  const download = async () => {
    if (!code) return;
    const { drawQr, qrFileName } = await import("@/lib/hosts/qr-code");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = code.side * SAVED_SCALE;
    const context = canvas.getContext("2d");
    if (!context) return;
    drawQr(context, code.modules, SAVED_SCALE);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = qrFileName(place);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    }, "image/png");
    void capture("host_qr_downloaded", { places, has_area: hasArea });
  };

  return (
    <div>
      <p className="mb-1.5 block text-sm font-medium text-slate-800">{labels.cardLabel}</p>
      <p className="text-sm leading-relaxed text-slate-600">{labels.cardHint}</p>
      <div ref={card} className="host-card mx-auto mt-4 max-w-xs rounded-2xl border border-slate-300 bg-white px-6 py-7 text-center">
        <p className="host-card-title text-xl font-bold leading-snug text-slate-900">{filled(labels.cardTitle, "city", city)}</p>
        {code ? (
          <svg
            role="img"
            aria-label={labels.codeAlt}
            viewBox={`0 0 ${code.side} ${code.side}`}
            shapeRendering="crispEdges"
            className="host-card-code mx-auto my-5 block h-48 w-48"
          >
            <rect width={code.side} height={code.side} fill="#ffffff" />
            <path d={code.path} fill="#000000" />
          </svg>
        ) : (
          <div aria-hidden="true" className="mx-auto my-5 h-48 w-48 rounded-lg bg-slate-100" />
        )}
        <p className="host-card-body text-sm leading-relaxed text-slate-700">{filled(labels.cardBody, "place", place)}</p>
        <p className="host-card-site mt-3 text-xs text-slate-500">monkeytravel.app</p>
      </div>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={() => print("card")} disabled={!code} className={PRIMARY}>
          {labels.printCard}
        </button>
        <button type="button" onClick={() => print("poster")} disabled={!code} className={SECONDARY}>
          {labels.printPoster}
        </button>
        <button type="button" onClick={() => void download()} disabled={!code} className={SECONDARY}>
          {labels.downloadCode}
        </button>
      </div>
    </div>
  );
}
