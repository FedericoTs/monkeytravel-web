import type { ReactNode } from "react";
import { VISA_DATA_LICENCE_URL, wikipediaVisaTable } from "@/lib/visa/dataset";

const LINK = "underline underline-offset-2 hover:text-slate-800";

/** The links in a line that credits the visa data: <wiki> to the passport's own table, <license> to its licence. */
export function visaSourceLinks(passport?: string) {
  const link = (href: string, rel: string) =>
    function SourceLink(text: ReactNode) {
      return (
        <a href={href} target="_blank" rel={rel} className={LINK}>
          {text}
        </a>
      );
    };
  return { wiki: link(wikipediaVisaTable(passport), "noopener"), license: link(VISA_DATA_LICENCE_URL, "noopener license") };
}
