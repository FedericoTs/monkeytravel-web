import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

/**
 * Signing up with an address that already has an account: Supabase answers with a stand-in user that has no
 * identities, and sends no email. The page said "Check your email" anyway, a dead end, wrote a profile for the
 * stand-in and counted a sign-up that never happened. It now says the account exists and offers a code to sign in.
 * A real new account is unchanged.
 */

const s = vi.hoisted(() => ({ search: "" }));
const push = vi.fn();
const signUp = vi.fn();
const signInWithOtp = vi.fn();
const verifyOtp = vi.fn();
const upsert = vi.fn(async () => ({ error: null }));
const trackSignup = vi.fn();
const captureUserSignedUp = vi.fn(async (_event: unknown) => {});

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(s.search) }));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
vi.mock("@/lib/i18n/routing", () => ({
  useRouter: () => ({ push, refresh: () => {} }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signUp, signInWithOtp, verifyOtp }, from: () => ({ upsert }) }),
}));
vi.mock("@/lib/analytics", () => ({ trackLogin: () => {}, setUserId: () => {}, trackSignup: (m: string) => trackSignup(m) }));
vi.mock("@/lib/posthog/events", () => ({ captureUserLoggedIn: async () => {}, captureUserSignedUp: (e: unknown) => captureUserSignedUp(e) }));
vi.mock("@/lib/posthog/identify", () => ({ identify: async () => {}, aliasAnonToUser: async () => {} }));
vi.mock("@/components/auth/OAuthButtons", () => ({ OAuthButtons: () => null }));

const DESTINATION = "/invite/abc";

const signUpAs = async (user: Record<string, unknown>) => {
  signUp.mockResolvedValue({ data: { user, session: null }, error: null });
  const { default: SignupPage } = await import("./signup/page");
  const { container } = render(<SignupPage />);
  fireEvent.change(container.querySelector("#email")!, { target: { value: "owner@example.com" } });
  fireEvent.change(container.querySelector("#password")!, { target: { value: "a-new-password" } });
  fireEvent.click(container.querySelector('button[type="submit"]')!);
  await waitFor(() => expect(signUp).toHaveBeenCalledTimes(1));
};

beforeEach(() => {
  s.search = "";
  signUp.mockReset();
  signInWithOtp.mockReset().mockResolvedValue({ error: null });
  verifyOtp.mockReset().mockResolvedValue({ error: null });
  for (const spy of [push, upsert, trackSignup, captureUserSignedUp]) spy.mockClear();
});

afterEach(cleanup);

describe("signing up with an address that already has an account", () => {
  it("says the account exists and offers a code, not an email that never comes", async () => {
    await signUpAs({ id: "stand-in", identities: [] });
    expect(await screen.findByText("existingTitle")).toBeTruthy();
    expect(screen.queryByText("checkEmailTitle")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "magicLink.send" }));
    await screen.findByText("magicLink.sentTitle");
    const [{ email, options }] = signInWithOtp.mock.calls[0];
    expect(email).toBe("owner@example.com");
    expect(options.shouldCreateUser).toBe(false);
  });

  it("writes no profile for the stand-in and counts no sign-up", async () => {
    await signUpAs({ id: "stand-in", identities: [] });
    await screen.findByText("existingTitle");
    expect(upsert).not.toHaveBeenCalled();
    expect(trackSignup).not.toHaveBeenCalled();
    expect(captureUserSignedUp).not.toHaveBeenCalled();
  });

  it("a code sign-in from there opens their trips, by the typed code or the emailed link", async () => {
    await signUpAs({ id: "stand-in", identities: [] });
    fireEvent.click(await screen.findByRole("button", { name: "magicLink.send" }));
    await screen.findByText("magicLink.sentTitle");
    expect(screen.queryByText("existingMessage")).toBeNull();
    expect(new URL(signInWithOtp.mock.calls[0][0].options.emailRedirectTo).searchParams.get("next")).toBe("/trips");
    fireEvent.change(screen.getByLabelText("magicLink.codePrompt"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "magicLink.codeSubmit" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/trips"));
  });

  it("goes back to the page they were on the way to, after a code sign-in", async () => {
    s.search = `redirect=${encodeURIComponent(`/it${DESTINATION}`)}`;
    await signUpAs({ id: "stand-in", identities: [] });
    fireEvent.click(await screen.findByRole("button", { name: "magicLink.send" }));
    await screen.findByText("magicLink.sentTitle");
    fireEvent.change(screen.getByLabelText("magicLink.codePrompt"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "magicLink.codeSubmit" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(DESTINATION));
  });

  it("keeps where they were going on the way to sign in with a password", async () => {
    s.search = `redirect=${encodeURIComponent(DESTINATION)}`;
    await signUpAs({ id: "stand-in", identities: [] });
    await screen.findByText("existingTitle");
    expect(screen.getByRole("link", { name: "existingLogin" }).getAttribute("href")).toBe(
      `/auth/login?redirect=${encodeURIComponent(DESTINATION)}`,
    );
  });
});

describe("signing up with a new address", () => {
  it("still asks them to confirm by email, and counts the sign-up", async () => {
    await signUpAs({ id: "new-user", identities: [{ id: "identity-1" }] });
    expect(await screen.findByText("checkEmailTitle")).toBeTruthy();
    expect(screen.queryByText("existingTitle")).toBeNull();
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(trackSignup).toHaveBeenCalledWith("email");
  });
});
