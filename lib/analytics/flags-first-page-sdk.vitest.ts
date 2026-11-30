// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import type { PostHog, PostHogConfig } from "posthog-js";
import { scrubCapture } from "./scrub-url";
import { keepKeysOutOfFlags } from "./flags-first-page";

/**
 * The installed SDK, set up as production sets it up (cookieless until the
 * banner is answered, the scrubber on events): a visitor whose first page is a
 * shared trip agrees, and the feature-flag request that follows carries that
 * first page. A second visitor's SDK, left as it was, shows the key it sent.
 * No request leaves the test: fetch and XHR are stubbed and the host cannot
 * resolve.
 */
const KEY = randomUUID();
const flagBodies: Record<string, string[]> = {};

const remember = (url: string, body: unknown) => {
  if (!url.includes("/flags")) return;
  const token = /"token":"([^"]+)"/.exec(String(body))?.[1] ?? "?";
  (flagBodies[token] ??= []).push(String(body));
};

const visitor = async (token: string, fixed: boolean): Promise<PostHog> => {
  const { default: posthog } = await import("posthog-js");
  const config: Partial<PostHogConfig> = {
    api_host: "https://posthog.invalid",
    defaults: "2025-05-24",
    cookieless_mode: "on_reject",
    person_profiles: "identified_only",
    capture_pageview: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_compression: true,
    before_send: scrubCapture,
    ...(fixed ? { loaded: (ph: PostHog) => keepKeysOutOfFlags(ph) } : {}),
  };
  const ph = posthog.init(token, config, token) as PostHog;
  // The banner answered "Accept all", as instrumentation-client.ts applies it, and the page counted: the SDK stores
  // the first page with the first event it captures.
  ph.opt_in_capturing({ captureEventName: false });
  ph.capture("$pageview");
  if (fixed) keepKeysOutOfFlags(ph);
  ph.reloadFeatureFlags();
  await vi.waitFor(() => expect(flagBodies[token]?.length ?? 0).toBeGreaterThan(0), { timeout: 3000 });
  return ph;
};

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      remember(String(url), init?.body);
      return new Response(JSON.stringify({ flags: {}, featureFlags: {}, featureFlagPayloads: {} }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      url = "";
      open(_method: string, url: string) {
        this.url = url;
      }
      send(body: unknown) {
        remember(this.url, body);
      }
      setRequestHeader() {}
    },
  );
  window.history.replaceState({}, "", `/es/shared/${KEY}?vote=1`);
  await visitor("left-as-it-was", false);
  await visitor("keys-kept-out", true);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("the feature-flag request after a visitor who came in on a shared trip agrees", () => {
  it("sends the first page with its key, from an SDK left as it was", () => {
    expect(flagBodies["left-as-it-was"].join("\n")).toContain(KEY);
  });

  it("holds no key once the first page is set for flags", () => {
    expect(flagBodies["keys-kept-out"].join("\n")).not.toContain(KEY);
  });

  it("still says which page it was", () => {
    const body = JSON.parse(flagBodies["keys-kept-out"].at(-1)!) as { person_properties: Record<string, string> };
    expect(body.person_properties.$initial_pathname).toBe("/es/shared/:token");
    expect(body.person_properties.$initial_current_url).toBe(`${window.location.origin}/es/shared/:token?vote=1`);
  });
});
