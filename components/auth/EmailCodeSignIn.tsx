"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { buildAuthCallbackUrl, splitLocalePrefix } from "@/lib/auth/callback-url";
import { validateEmail } from "@/lib/auth-errors";
import {
  OTP_CODE_LENGTH,
  OTP_TRANSIENT_RETRY_DELAY_MS,
  OTP_VERIFY_TYPES,
  classifyOtpError,
  isCompleteOtpCode,
  normalizeOtpCode,
  otpErrorMessageKey,
  otpSendFailureKey,
  shouldRetrySameType,
  shouldTryNextType,
  type OtpErrorKind,
} from "@/lib/auth/otp-code";

/** Supabase's answer to a code for an address with no account, when codes may not make one. */
function isNoAccount(err: unknown): boolean {
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  return code === "otp_disabled" || /signups not allowed/i.test(typeof message === "string" ? message : "");
}

/**
 * Signing in with a six-digit code sent by email, the way the planner makes accounts. Those accounts never had a
 * password their owner knows, so a page that offers only a password and Google has no way back in for them.
 *
 * It never makes an account: an address without one is told so. The email also carries a link that ends on
 * `redirect`; a typed code calls `onSignedIn`, which takes the page where a password sign-in would.
 */
export function EmailCodeSignIn({
  email,
  redirect,
  onSignedIn,
  onSentChange,
}: {
  email: string;
  redirect: string;
  onSignedIn: () => void | Promise<void>;
  /** Told when the code step opens and closes, so the page can put its password form away meanwhile. */
  onSentChange?: (sent: boolean) => void;
}) {
  const t = useTranslations("common.authPrompt");
  const tLogin = useTranslations("auth.login");
  const locale = useLocale();
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const address = email.trim();

  const open = (next: boolean) => {
    setSent(next);
    setError(null);
    setResent(false);
    onSentChange?.(next);
  };

  const emailCode = async () => {
    const { error: otpError } = await createClient().auth.signInWithOtp({
      email: address,
      options: {
        // The emailed link lands where the typed code would. The callback puts the language back on the path.
        emailRedirectTo: buildAuthCallbackUrl(window.location.origin, { next: splitLocalePrefix(redirect).rest, locale }),
        shouldCreateUser: false,
      },
    });
    if (otpError) throw otpError;
  };

  const sendFailure = (err: unknown) => (isNoAccount(err) ? tLogin("codeNoAccount") : t(otpSendFailureKey(err)));

  const send = async () => {
    if (sending) return;
    if (validateEmail(address)) {
      setError(tLogin("codeNeedsEmail"));
      return;
    }
    setSending(true);
    setError(null);
    try {
      await emailCode();
      setCode("");
      open(true);
    } catch (err) {
      setError(sendFailure(err));
    } finally {
      setSending(false);
    }
  };

  // Only the newest code works: the same address gets a fresh email.
  const resend = async () => {
    if (sending || verifying) return;
    setSending(true);
    setError(null);
    setResent(false);
    try {
      await emailCode();
      setCode("");
      setResent(true);
    } catch (err) {
      setError(sendFailure(err));
    } finally {
      setSending(false);
    }
  };

  // Supabase types a code by the email that carried it, which the page can't know: each type is tried while the
  // answer looks like a wrong type, one retry when the gateway never judged it (lib/auth/otp-code.ts).
  const verify = async () => {
    const token = normalizeOtpCode(code);
    if (!isCompleteOtpCode(token) || verifying) return;
    setVerifying(true);
    setError(null);
    setResent(false);
    try {
      const auth = createClient().auth;
      let kind: OtpErrorKind = "unknown";
      for (const type of OTP_VERIFY_TYPES) {
        let { error: vErr } = await auth.verifyOtp({ email: address, token, type });
        if (vErr && shouldRetrySameType(classifyOtpError(vErr.message, vErr.status))) {
          await new Promise((resolve) => setTimeout(resolve, OTP_TRANSIENT_RETRY_DELAY_MS));
          ({ error: vErr } = await auth.verifyOtp({ email: address, token, type }));
        }
        if (!vErr) {
          await onSignedIn();
          return;
        }
        kind = classifyOtpError(vErr.message, vErr.status);
        if (!shouldTryNextType(kind)) break;
      }
      setError(t(otpErrorMessageKey(kind)));
    } catch (err) {
      setError(t(otpErrorMessageKey(classifyOtpError(err instanceof Error ? err.message : null))));
    } finally {
      setVerifying(false);
    }
  };

  if (!sent) {
    return (
      <div className="mt-3">
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending}
          className="w-full py-3 rounded-lg border border-slate-300 bg-white font-medium text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {sending ? t("magicLink.sending") : t("magicLink.send")}
        </button>
        {error && (
          <p role="alert" className="text-sm text-red-600 mt-2">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-center">
        <h2 className="text-lg font-semibold text-slate-900">{t("magicLink.sentTitle")}</h2>
        <p className="text-sm text-slate-600 mt-1">{t("magicLink.sentSubtitle", { email: address })}</p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 space-y-2.5">
        <label htmlFor="login-otp-code" className="block text-sm font-medium text-slate-700">
          {t("magicLink.codePrompt")}
        </label>
        <div className="flex items-center gap-2">
          <input
            id="login-otp-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={OTP_CODE_LENGTH}
            value={code}
            onChange={(e) => {
              setCode(normalizeOtpCode(e.target.value));
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void verify();
              }
            }}
            placeholder={"0".repeat(OTP_CODE_LENGTH)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-otp-code-error" : undefined}
            className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center text-lg font-semibold tracking-[0.4em] text-slate-900 tabular-nums focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-300"
          />
          <button
            type="button"
            onClick={() => void verify()}
            disabled={!isCompleteOtpCode(code) || verifying}
            className="min-h-[44px] shrink-0 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {verifying ? t("magicLink.codeVerifying") : t("magicLink.codeSubmit")}
          </button>
        </div>
        {error && (
          <p id="login-otp-code-error" role="alert" className="text-xs text-rose-600">
            {error}
          </p>
        )}
        {resent && (
          <p role="status" className="text-xs text-slate-600">
            {t("magicLink.codeResent", { email: address })}
          </p>
        )}
        <button
          type="button"
          onClick={() => void resend()}
          disabled={sending || verifying}
          className="min-h-[44px] text-sm font-medium text-slate-700 underline hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? t("magicLink.codeResending") : t("magicLink.codeResend")}
        </button>
      </div>
      <p className="text-xs text-slate-600 text-center">{t("magicLink.noEmailHint")}</p>
      <button
        type="button"
        onClick={() => open(false)}
        className="block mx-auto min-h-[44px] text-sm font-medium text-[var(--foreground)] underline decoration-[var(--primary)] underline-offset-2 hover:decoration-2"
      >
        {tLogin("usePassword")}
      </button>
    </div>
  );
}
