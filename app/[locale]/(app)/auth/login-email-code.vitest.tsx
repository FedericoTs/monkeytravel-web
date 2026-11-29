import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

/**
 * The planner makes accounts with a code sent by email, so most email accounts have no password their owner knows.
 * The sign-in page offered only a password and Google: an owner coming back for a saved trip on another device had
 * no way in. It now sends a code too, and a code sign-in ends where a password one does.
 */

const s = vi.hoisted(() => ({ search: "", profile: null as Record<string, unknown> | null }));
const push = vi.fn();
const refresh = vi.fn();
const signInWithOtp = vi.fn();
const verifyOtp = vi.fn();
const signInWithPassword = vi.fn();
const update = vi.fn();
const trackLogin = vi.fn();
const captureUserLoggedIn = vi.fn(async (_event: unknown) => {});

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(s.search) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/lib/i18n/routing", () => ({
  useRouter: () => ({ push, refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signInWithOtp,
      verifyOtp,
      signInWithPassword,
      getUser: async () => ({ data: { user: { id: "user-1", email: "owner@example.com" } } }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: s.profile, error: null }) }) }),
      update: (values: unknown) => {
        update(values);
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));
vi.mock("@/lib/analytics", () => ({ trackLogin: (m: string) => trackLogin(m), setUserId: () => {}, trackSignup: () => {} }));
vi.mock("@/lib/posthog/events", () => ({ captureUserLoggedIn: (e: unknown) => captureUserLoggedIn(e), captureUserSignedUp: async () => {} }));
vi.mock("@/lib/posthog/identify", () => ({ identify: async () => {}, aliasAnonToUser: async () => {} }));
vi.mock("@/components/auth/OAuthButtons", () => ({ OAuthButtons: () => null }));

const TRIP = "/trips/0f3c1a2b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

const show = async (redirect?: string) => {
  s.search = redirect === undefined ? "" : `redirect=${encodeURIComponent(redirect)}`;
  const { default: LoginPage } = await import("./login/page");
  return render(<LoginPage />);
};
const typeEmail = (container: HTMLElement, value = "owner@example.com") =>
  fireEvent.change(container.querySelector("#email")!, { target: { value } });
const signInWithCode = async () => {
  fireEvent.click(screen.getByRole("button", { name: "magicLink.send" }));
  await screen.findByText("magicLink.sentTitle");
  fireEvent.change(screen.getByLabelText("magicLink.codePrompt"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "magicLink.codeSubmit" }));
};

beforeEach(() => {
  s.profile = { welcome_completed: true, onboarding_completed: true, login_count: 2 };
  for (const spy of [push, refresh, update, trackLogin, captureUserLoggedIn]) spy.mockClear();
  signInWithOtp.mockReset().mockResolvedValue({ error: null });
  verifyOtp.mockReset().mockResolvedValue({ error: null });
  signInWithPassword.mockReset().mockResolvedValue({ error: null });
});

afterEach(cleanup);

describe("signing in with a code on the sign-in page", () => {
  it("sends a code to the typed address, and the password form steps aside for it", async () => {
    const { container } = await show();
    typeEmail(container);
    await signInWithCode();
    expect(signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({ email: "owner@example.com" }));
    expect(container.querySelector("#password")).toBeNull();
  });

  it("opens the private trip they came for, like a password does", async () => {
    s.profile = { welcome_completed: false, onboarding_completed: false, login_count: 2 };
    const { container } = await show(TRIP);
    typeEmail(container);
    await signInWithCode();
    await waitFor(() => expect(push).toHaveBeenCalledWith(TRIP));
    expect(push).toHaveBeenCalledTimes(1);
    // The emailed link, opened instead of typing the code, ends on the trip too.
    expect(new URL(signInWithOtp.mock.calls[0][0].options.emailRedirectTo).searchParams.get("next")).toBe(TRIP);
    expect(update).toHaveBeenCalledWith({ login_count: 3 });
    expect(captureUserLoggedIn).toHaveBeenCalledWith({ method: "magic-link" });
    expect(trackLogin).toHaveBeenCalledWith("email");
  });

  it("takes the same first-visit turns as a password when there is no page to go back to", async () => {
    s.profile = { welcome_completed: false, onboarding_completed: false, login_count: 0 };
    const { container } = await show();
    typeEmail(container);
    await signInWithCode();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/welcome"));
  });

  it("leaves the password as it was: the form's one submit signs in with it, and sends no code", async () => {
    const { container } = await show();
    typeEmail(container);
    fireEvent.change(container.querySelector("#password")!, { target: { value: "correct horse" } });
    const submits = container.querySelectorAll('button[type="submit"]');
    expect(submits).toHaveLength(1);
    fireEvent.click(submits[0]);
    await waitFor(() => expect(signInWithPassword).toHaveBeenCalledWith({ email: "owner@example.com", password: "correct horse" }));
    expect(signInWithOtp).not.toHaveBeenCalled();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/trips"));
    expect(captureUserLoggedIn).toHaveBeenCalledWith({ method: "email" });
  });
});
