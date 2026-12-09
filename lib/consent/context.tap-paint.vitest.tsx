/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

/**
 * A consent tap's answer is the card going away, and the choice kept. What the
 * choice sets off (the change event the tags and PostHog listen to, the
 * decision's record, the account copy) waits until that frame is painted: run
 * inside the tap, it held the card on screen. It still runs, once, when no
 * frame comes (a hidden tab) and when the page is being left.
 */

vi.mock("./consent-event-client", () => ({
  buildConsentEvent: vi.fn((kind: string) => ({ event: kind })),
  sendConsentEvent: vi.fn(),
}));
vi.mock("./storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./storage")>()),
  loadConsentFromSupabase: vi.fn(async () => null),
  syncConsentToSupabase: vi.fn(async () => true),
}));

import { ConsentProvider, useConsent } from "./context";
import { CONSENT_CHANGE_EVENT, DEFAULT_CONSENT_STATE, FULL_CONSENT_STATE, type ConsentState } from "./types";
import { sendConsentEvent } from "./consent-event-client";
import { loadLocalConsent, syncConsentToSupabase } from "./storage";

type Choice = "acceptAll" | "acceptEssentialOnly";

const heard: ConsentState[] = [];
const listen = (e: Event) => heard.push((e as CustomEvent<ConsentState>).detail);
// Every banner state the card rendered with; the last is what shows.
const banners: string[] = [];
const banner = () => banners[banners.length - 1];

function Card({ choice }: { choice: Choice }) {
  const consent = useConsent();
  banners.push(consent.bannerStatus);
  return <button onClick={() => consent[choice]("card")}>tap</button>;
}

async function tap(choice: Choice, userId: string | null = null) {
  const view = render(
    <ConsentProvider userId={userId}>
      <Card choice={choice} />
    </ConsentProvider>
  );
  // Nothing stored: the card shows once the stored consent has loaded (signed in, after the account's copy).
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
  expect(banner()).toBe("visible");
  act(() => view.getByText("tap").click());
}

/** The frame the tap produced is painted, and the task queued behind it runs. */
const paint = () =>
  act(() => {
    vi.advanceTimersToNextFrame();
    vi.advanceTimersByTime(1);
  });

beforeEach(() => {
  localStorage.clear();
  heard.length = 0;
  banners.length = 0;
  vi.mocked(sendConsentEvent).mockClear();
  vi.mocked(syncConsentToSupabase).mockClear();
  window.addEventListener(CONSENT_CHANGE_EVENT, listen);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
});

afterEach(() => {
  window.removeEventListener(CONSENT_CHANGE_EVENT, listen);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a consent tap paints first", () => {
  it.each([
    ["acceptAll", FULL_CONSENT_STATE, "accept_all"],
    ["acceptEssentialOnly", DEFAULT_CONSENT_STATE, "essential_only"],
  ] as const)("%s: the card goes and the choice is kept in the tap; the rest after the frame", async (choice, state, kind) => {
    await tap(choice);
    expect(banner()).toBe("hidden");
    expect(loadLocalConsent()?.consent).toEqual(state);
    expect(heard).toEqual([]);
    expect(sendConsentEvent).not.toHaveBeenCalled();

    paint();
    expect(heard).toEqual([state]);
    expect(sendConsentEvent).toHaveBeenCalledTimes(1);
    expect(sendConsentEvent).toHaveBeenCalledWith({ event: kind });
  });

  it("runs once, whatever comes after", async () => {
    await tap("acceptAll");
    paint();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    window.dispatchEvent(new Event("pagehide"));
    expect(heard).toHaveLength(1);
    expect(sendConsentEvent).toHaveBeenCalledTimes(1);
  });

  it("a page being left records the choice before it goes", async () => {
    await tap("acceptAll");
    window.dispatchEvent(new Event("pagehide"));
    expect(heard).toEqual([FULL_CONSENT_STATE]);
    expect(sendConsentEvent).toHaveBeenCalledTimes(1);
  });

  it("a hidden tab, which paints no frame, still records the choice", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    await tap("acceptEssentialOnly");
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(heard).toEqual([DEFAULT_CONSENT_STATE]);
    expect(sendConsentEvent).toHaveBeenCalledTimes(1);
  });

  it("signed in: the account's copy also waits for the frame", async () => {
    await tap("acceptAll", "user-1");
    expect(syncConsentToSupabase).not.toHaveBeenCalled();
    paint();
    expect(syncConsentToSupabase).toHaveBeenCalledWith("user-1", FULL_CONSENT_STATE);
  });
});
