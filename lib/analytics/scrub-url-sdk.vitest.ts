// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomBytes, randomUUID } from "crypto";
import { scrubCapture } from "./scrub-url";

/**
 * The installed SDK, not a hand-written event: what it builds for a page view,
 * a click on a link and a page left must reach before_send in a shape the
 * scrubber reads. No request leaves the test: fetch and XHR are stubbed and
 * the host cannot resolve.
 */
const KEY = randomUUID();
const DAY_KEY = `1900000000.${randomBytes(32).toString("base64url")}`;

type Sent = { event: string; properties: Record<string, unknown> };
const sent: Sent[] = [];

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      open() {}
      send() {}
      setRequestHeader() {}
    },
  );
  window.history.replaceState({}, "", `/es/shared/${KEY}?vote=1`);
  document.body.innerHTML =
    `<div class="banner"><a id="signup" href="/auth/signup?redirect=${encodeURIComponent(`/shared/${KEY}`)}">Save this trip</a></div>` +
    `<a id="open" href="${window.location.origin}/shared/${KEY}">${window.location.origin}/shared/${KEY}</a>` +
    `<a id="day" href="/es/day/7f3c/2027-03-26?k=${DAY_KEY}&slot=d2">Day 2</a>`;

  const { default: posthog } = await import("posthog-js");
  posthog.init("unit-test", {
    api_host: "https://posthog.invalid",
    defaults: "2025-05-24",
    persistence: "memory",
    capture_pageview: false,
    disable_session_recording: true,
    disable_surveys: true,
    advanced_disable_flags: true,
    before_send: scrubCapture,
  });
  posthog.on("eventCaptured", (event: Sent) => sent.push(event));

  // jsdom cannot follow a link, and three clicks on one spot would add a rage click.
  document.addEventListener("click", (event) => event.preventDefault());
  posthog.capture("$pageview");
  ["signup", "open", "day"].forEach((id, at) => {
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200 * at, clientY: 200 * at });
    document.getElementById(id)!.dispatchEvent(click);
  });
  posthog.capture("$pageleave");
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("what the PostHog SDK sends from a shared trip's page", () => {
  it("sent the page view, the three clicks and the page left", () => {
    expect(sent.map((e) => e.event)).toEqual(["$pageview", "$autocapture", "$autocapture", "$autocapture", "$pageleave"]);
  });

  it("holds no key anywhere in them", () => {
    const all = JSON.stringify(sent);
    expect(all).not.toContain(KEY);
    expect(all).not.toContain(DAY_KEY);
  });

  it("keeps the page and the links readable", () => {
    expect(sent[0].properties.$current_url).toBe(`${window.location.origin}/es/shared/:token?vote=1`);
    expect(sent[0].properties.$pathname).toBe("/es/shared/:token");
    const clicked = sent.slice(1, 4).map((e) => JSON.stringify(e.properties));
    expect(clicked[0]).toContain("/auth/signup?redirect=%2Fshared%2F:token");
    expect(clicked[1]).toContain("/shared/:token");
    expect(clicked[2]).toContain("/es/day/7f3c/2027-03-26");
    expect(clicked[2]).toContain("slot=d2");
  });
});
