"use client";

import { useState, useRef, useEffect } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter, usePathname } from "next/navigation";
import { Globe, Check, ChevronDown } from "lucide-react";
import { locales, localeNames, localeFlags, type Locale } from "@/i18n";

interface LanguageSwitcherProps {
  variant?: "dropdown" | "inline";
  showLabel?: boolean;
  className?: string;
}

// Keeps the chosen language for the next visit.
//
// `Secure` only over https — a Secure cookie is silently DROPPED on plain
// http, which would break locale switching on localhost. Production is
// https-only (HSTS preload), so this is always set for real users.
//
// No `HttpOnly` here, deliberately: this is the client-side write, so the
// flag would stop the switcher working at all. next-intl takes the same
// position — its localeCookie config exposes `secure` and `sameSite` but
// not `httpOnly`. The cookie holds a UI language, not a credential.
function writeLocaleCookie(locale: Locale) {
  const secureFlag = window.location.protocol === "https:" ? ";Secure" : "";
  document.cookie = `NEXT_LOCALE=${locale};path=/;max-age=31536000;SameSite=Lax${secureFlag}`;
}

export default function LanguageSwitcher({
  variant = "dropdown",
  showLabel = true,
  className = "",
}: LanguageSwitcherProps) {
  const t = useTranslations("common.language");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleLanguageChange = (newLocale: Locale) => {
    // Remove current locale prefix if present
    let pathWithoutLocale = pathname;
    for (const loc of locales) {
      if (pathname.startsWith(`/${loc}/`) || pathname === `/${loc}`) {
        pathWithoutLocale = pathname.slice(loc.length + 1) || "/";
        break;
      }
    }

    // Build new path
    const newPath =
      newLocale === "en"
        ? pathWithoutLocale || "/"
        : `/${newLocale}${pathWithoutLocale === "/" ? "" : pathWithoutLocale}`;

    writeLocaleCookie(newLocale);

    // The same page in the new language: what follows the path goes with it, since a link's
    // details (a quiz result's friends, a host's place and picks) live there.
    router.push(`${newPath}${window.location.search}${window.location.hash}`);
    setIsOpen(false);
  };

  if (variant === "inline") {
    return (
      <div className={`flex items-center gap-2 ${className}`}>
        {locales.map((loc) => (
          <button
            key={loc}
            onClick={() => handleLanguageChange(loc)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
              locale === loc
                ? "bg-[var(--primary)] text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {localeFlags[loc]} {showLabel && localeNames[loc]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div ref={dropdownRef} className={`relative ${className}`}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
        aria-label={t("select")}
      >
        <Globe className="w-4 h-4" />
        {showLabel && (
          <>
            <span className="hidden sm:inline">{localeNames[locale]}</span>
            <span className="sm:hidden">{localeFlags[locale]}</span>
          </>
        )}
        <ChevronDown
          className={`w-3 h-3 transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-1 py-1 bg-white rounded-lg shadow-lg border border-slate-200 min-w-[160px] z-50">
          {locales.map((loc) => (
            <button
              key={loc}
              onClick={() => handleLanguageChange(loc)}
              className={`w-full flex items-center justify-between px-4 py-2 text-sm transition-colors ${
                locale === loc
                  ? "bg-[var(--primary)]/5 text-[var(--primary-ink)]"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <span className="flex items-center gap-2">
                <span>{localeFlags[loc]}</span>
                <span>{localeNames[loc]}</span>
              </span>
              {locale === loc && <Check className="w-4 h-4" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
