import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Accounts made in the planner were made with a code sent by email, so their owners never knew a password. Signing in
 * with a code is the way back in for them: the code goes to the typed address, never makes an account, and lands where
 * the visitor was going.
 */

const signInWithOtp = vi.fn();
const verifyOtp = vi.fn();

vi.mock("next-intl", () => ({ useLocale: () => "it", useTranslations: () => (key: string) => key }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signInWithOtp, verifyOtp } }) }));

import { EmailCodeSignIn } from "./EmailCodeSignIn";

const TRIP = "/trips/0f3c1a2b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const onSignedIn = vi.fn();
const onSentChange = vi.fn();

const show = (email = "owner@example.com", redirect = `/it${TRIP}`) =>
  render(<EmailCodeSignIn email={email} redirect={redirect} onSignedIn={onSignedIn} onSentChange={onSentChange} />);

const send = () => fireEvent.click(screen.getByRole("button", { name: "magicLink.send" }));
const typeCode = (value: string) => fireEvent.change(screen.getByLabelText("magicLink.codePrompt"), { target: { value } });
const verify = () => fireEvent.click(screen.getByRole("button", { name: "magicLink.codeSubmit" }));

beforeEach(() => {
  signInWithOtp.mockReset().mockResolvedValue({ error: null });
  verifyOtp.mockReset().mockResolvedValue({ error: null });
  onSignedIn.mockReset();
  onSentChange.mockReset();
});

afterEach(cleanup);

describe("signing in with a code sent by email", () => {
  it("sends the code to the typed address, never makes an account, and comes back to the page it came from", async () => {
    show("  owner@example.com ");
    send();
    await screen.findByText("magicLink.sentTitle");
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    const [{ email, options }] = signInWithOtp.mock.calls[0];
    expect(email).toBe("owner@example.com");
    expect(options.shouldCreateUser).toBe(false);
    const back = new URL(options.emailRedirectTo);
    expect(back.pathname).toBe("/auth/callback");
    expect(back.searchParams.get("next")).toBe(TRIP);
    expect(back.searchParams.get("locale")).toBe("it");
    expect(onSentChange).toHaveBeenLastCalledWith(true);
  });

  it("asks for the address first when it is missing or not an address, and sends nothing", async () => {
    show("");
    send();
    expect(await screen.findByText("codeNeedsEmail")).toBeTruthy();
    cleanup();
    show("owner-at-example");
    send();
    expect(await screen.findByText("codeNeedsEmail")).toBeTruthy();
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(onSentChange).not.toHaveBeenCalledWith(true);
  });

  it("tells an address with no account so, and opens no code step", async () => {
    // Supabase says it by its code, and older answers by their words only.
    for (const error of [{ code: "otp_disabled", message: "x", status: 422 }, { message: "Signups not allowed for otp", status: 422 }]) {
      signInWithOtp.mockResolvedValueOnce({ error });
      show();
      send();
      expect(await screen.findByText("codeNoAccount")).toBeTruthy();
      expect(screen.queryByText("magicLink.sentTitle")).toBeNull();
      cleanup();
    }
    expect(onSentChange).not.toHaveBeenCalledWith(true);
  });

  it("names a wait instead of a wrong address when the email can't go yet", async () => {
    signInWithOtp.mockResolvedValueOnce({ error: { message: "For security purposes, you can only request this after 42 seconds.", status: 429 } });
    show();
    send();
    expect(await screen.findByText("magicLink.codeRateLimited")).toBeTruthy();
  });

  it("signs in with the code, trying each kind of email the code could have come in", async () => {
    verifyOtp.mockResolvedValueOnce({ error: { message: "Invalid OTP" } });
    show();
    send();
    await screen.findByText("magicLink.sentTitle");
    // A length limit on the field makes a browser cut the paste at six characters before the digits are picked
    // out, and a change event set by a test never shows it: the field must carry none.
    expect(screen.getByLabelText("magicLink.codePrompt").hasAttribute("maxlength")).toBe(false);
    typeCode("Your code: 123 456");
    verify();
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(verifyOtp.mock.calls.map(([args]) => args)).toEqual([
      { email: "owner@example.com", token: "123456", type: "email" },
      { email: "owner@example.com", token: "123456", type: "signup" },
    ]);
  });

  it("tries the same code once more when the sign-in service never judged it", async () => {
    verifyOtp.mockResolvedValueOnce({ error: { message: "Gateway Timeout", status: 504 } });
    show();
    send();
    await screen.findByText("magicLink.sentTitle");
    typeCode("123456");
    verify();
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(verifyOtp.mock.calls.map(([args]) => args.type)).toEqual(["email", "email"]);
  });

  it("says a wrong code is wrong and stays on the code", async () => {
    verifyOtp.mockResolvedValue({ error: { message: "Invalid OTP" } });
    show();
    send();
    await screen.findByText("magicLink.sentTitle");
    typeCode("654321");
    verify();
    expect(await screen.findByText("magicLink.codeInvalid")).toBeTruthy();
    expect(verifyOtp).toHaveBeenCalledTimes(3);
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(screen.getByLabelText("magicLink.codePrompt")).toBeTruthy();
  });

  it("stops at an expired code instead of trying it three times", async () => {
    verifyOtp.mockResolvedValue({ error: { message: "Token has expired or is invalid" } });
    show();
    send();
    await screen.findByText("magicLink.sentTitle");
    typeCode("111111");
    verify();
    expect(await screen.findByText("magicLink.codeExpired")).toBeTruthy();
    expect(verifyOtp).toHaveBeenCalledTimes(1);
  });

  it("sends a new code to the same address, and goes back to the password in one tap", async () => {
    show();
    send();
    await screen.findByText("magicLink.sentTitle");
    fireEvent.click(screen.getByRole("button", { name: "magicLink.codeResend" }));
    expect(await screen.findByText("magicLink.codeResent")).toBeTruthy();
    expect(signInWithOtp).toHaveBeenCalledTimes(2);
    expect(signInWithOtp.mock.calls[1][0]).toEqual(signInWithOtp.mock.calls[0][0]);

    fireEvent.click(screen.getByRole("button", { name: "usePassword" }));
    expect(onSentChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText("magicLink.sentTitle")).toBeNull();
    expect(screen.getByRole("button", { name: "magicLink.send" })).toBeTruthy();
  });
});
