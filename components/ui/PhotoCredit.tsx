"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { commonsPage, licenceUrl, readCredit, type PhotoCredit as Credit } from "@/lib/images/wikimedia-credit";
import { pexelsPage } from "@/lib/images/shown-photo";

/**
 * The credit a Wikimedia photo's licence asks for where the photo shows: its
 * author, linked to the photo's Commons page, and its licence, linked to the
 * licence itself. A stock photo links to its page on Pexels. Other photos get
 * nothing. A click on the credit doesn't reach the card underneath.
 */

function useCreditText() {
  const t = useTranslations("common.photoCredit");
  return (c: Credit) => t("text", { author: c.author || "Wikimedia Commons", license: c.license });
}

/** A photo's credit in words, for the title of one drawn inside a button, where no link fits. None for a photo that asks for none. */
export function useCreditOf(): (src: string | null | undefined) => string | undefined {
  const t = useTranslations("common.photoCredit");
  const text = useCreditText();
  return (src) => {
    const credit = readCredit(src);
    return credit ? text(credit) : pexelsPage(src) ? t("stock") : undefined;
  };
}

const creditLink = (href: string) =>
  function CreditLink(chunks: ReactNode) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="min-h-0! min-w-0! underline-offset-2 hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        {chunks}
      </a>
    );
  };

/** The credit's words, the author and the licence each a link. */
export function CreditLinks({ credit }: { credit: Credit }) {
  const t = useTranslations("common.photoCredit");
  const deed = licenceUrl(credit.license);
  return (
    <>
      {t.rich("linked", {
        author: credit.author || "Wikimedia Commons",
        license: credit.license,
        source: creditLink(commonsPage(credit.file)),
        deed: deed ? creditLink(deed) : (chunks) => chunks,
      })}
    </>
  );
}

/** The link a stock photo's service asks for, in words. */
export function StockCredit({ page }: { page: string }) {
  return <>{useTranslations("common.photoCredit").rich("stockLinked", { source: creditLink(page) })}</>;
}

/** The credit over a photo, in a corner of its (positioned) container. Long, it wraps: the licence stays in view. */
export function PhotoCredit({ src, className = "bottom-2 right-2" }: { src: string | null | undefined; className?: string }) {
  const credit = readCredit(src);
  const page = pexelsPage(src);
  if (!credit && !page) return null;
  return (
    <span
      className={`absolute z-10 max-w-[85%] rounded bg-black/40 px-1.5 py-0.5 text-[10px] leading-tight text-white/90 ${className}`}
    >
      {credit ? <CreditLinks credit={credit} /> : page && <StockCredit page={page} />}
    </span>
  );
}

/** A thumbnail too small for a credit line: the photo links to its Commons page, the credit in its title. */
export function CreditedThumb({ src, children }: { src: string | null | undefined; children: ReactNode }) {
  const text = useCreditOf()(src);
  const credit = readCredit(src);
  const page = credit ? commonsPage(credit.file) : pexelsPage(src);
  if (!page) return <>{children}</>;
  return (
    <a
      href={page}
      target="_blank"
      rel="noopener noreferrer"
      title={text}
      aria-label={text}
      onClick={(e) => e.stopPropagation()}
      className="block h-full w-full"
    >
      {children}
    </a>
  );
}
