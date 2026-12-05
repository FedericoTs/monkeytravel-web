import { describe, it, expect } from "vitest";
import { randomBytes, randomUUID } from "crypto";
import { readFileSync } from "fs";
import { scrubCapture, scrubUrl } from "./scrub-url";

const SITE = "https://monkeytravel.app";
// Shaped like the real keys: a share link's, a day link's, an emailed answer link's.
const KEY = randomUUID();
const OTHER_KEY = randomUUID();
const DAY_KEY = `1900000000.${randomBytes(32).toString("base64url")}`;
const ANSWER_KEY = `${randomBytes(48).toString("base64url")}.${randomBytes(32).toString("base64url")}`;
const inside = encodeURIComponent;

describe("scrubUrl", () => {
  it.each([
    [`${SITE}/es/shared/a1B2c3D4e5?ref=wa`, `${SITE}/es/shared/:token?ref=wa`],
    [`${SITE}/shared/a1B2c3D4e5`, `${SITE}/shared/:token`],
    [`${SITE}/it/invite/Zx9_token-01`, `${SITE}/it/invite/:token`],
    [`${SITE}/pt/feedback/fb-token-77`, `${SITE}/pt/feedback/:token`],
    [`${SITE}/join/K7Q2LM`, `${SITE}/join/:code`],
    ["/es/shared/a1B2c3D4e5", "/es/shared/:token"],
    [`${SITE}/shared/${KEY}/story`, `${SITE}/shared/:token/story`],
    [`${SITE}/shared/${KEY}#day-2`, `${SITE}/shared/:token#day-2`],
    [`${SITE}/shared/${KEY}?ref=wa#day-2`, `${SITE}/shared/:token?ref=wa#day-2`],
    [`${SITE}/pt/feedback/${ANSWER_KEY}`, `${SITE}/pt/feedback/:token`],
  ])("replaces the key in a link's path: %s", (url, scrubbed) => {
    expect(scrubUrl(url)).toBe(scrubbed);
  });

  it.each([
    [`${SITE}/es/day/7f3c/2027-03-25?k=SIGNED&s=SEND`, `${SITE}/es/day/7f3c/2027-03-25`],
    [`${SITE}/unsubscribe?token=abc123&lang=it`, `${SITE}/unsubscribe?lang=it`],
    [`${SITE}/es/auth/callback?code=xyz&next=%2Ftrips`, `${SITE}/es/auth/callback?next=%2Ftrips`],
    [`${SITE}/auth/confirm?token_hash=th&type=email`, `${SITE}/auth/confirm?type=email`],
    [`${SITE}/feedback/need?t=${ANSWER_KEY}&need=stay&slot=r1`, `${SITE}/feedback/:token?need=stay&slot=r1`],
    [`${SITE}/it/feedback/went?t=${ANSWER_KEY}&answer=yes`, `${SITE}/it/feedback/:token?answer=yes`],
  ])("drops keys from the query: %s", (url, scrubbed) => {
    expect(scrubUrl(url)).toBe(scrubbed);
  });

  it.each([
    [`${SITE}/auth/signup?redirect=${inside(`/shared/${KEY}`)}`, `${SITE}/auth/signup?redirect=%2Fshared%2F:token`],
    [
      `${SITE}/es/auth/login?redirect=${inside(`/invite/${KEY}`)}&from=onboarding`,
      `${SITE}/es/auth/login?redirect=%2Finvite%2F:token&from=onboarding`,
    ],
    [`${SITE}/auth/login?redirect=/shared/${KEY}`, `${SITE}/auth/login?redirect=/shared/:token`],
    [`${SITE}/auth/login?redirect=%2fshared%2f${KEY}`, `${SITE}/auth/login?redirect=%2fshared%2f:token`],
    [
      `${SITE}/onboarding?redirect=${inside(`/auth/signup?redirect=${inside(`/join/${KEY}`)}`)}`,
      `${SITE}/onboarding?redirect=%2Fauth%2Fsignup%3Fredirect%3D%252Fjoin%252F:code`,
    ],
    [
      `${SITE}/auth/login?redirect=${inside(`/day/7f3c/2027-03-25?k=${DAY_KEY}&slot=d1`)}`,
      `${SITE}/auth/login?redirect=%2Fday%2F7f3c%2F2027-03-25%3Fk%3D:key%26slot%3Dd1`,
    ],
    [
      `${SITE}/auth/login?redirect=${inside(`/day/7f3c/2027-03-25?slot=d1&s=${DAY_KEY}`)}`,
      `${SITE}/auth/login?redirect=%2Fday%2F7f3c%2F2027-03-25%3Fslot%3Dd1%26s%3D:key`,
    ],
    [
      `${SITE}/onboarding?redirect=${inside(`/auth/login?redirect=${inside(`/day/7f3c/2027-03-25?k=${DAY_KEY}`)}`)}`,
      `${SITE}/onboarding?redirect=%2Fauth%2Flogin%3Fredirect%3D%252Fday%252F7f3c%252F2027-03-25%253Fk%253D:key`,
    ],
    [
      `${SITE}/auth/login?redirect=%2fday%2f7f3c%2f2027-03-25%3fk%3d${DAY_KEY}`,
      `${SITE}/auth/login?redirect=%2fday%2f7f3c%2f2027-03-25%3fk%3d:key`,
    ],
    [
      `https://wa.me/?text=${inside(`Our trip? ${SITE}/es/shared/${KEY}`)}`,
      `https://wa.me/?text=Our%20trip%3F%20https%3A%2F%2Fmonkeytravel.app%2Fes%2Fshared%2F:token`,
    ],
  ])("replaces a key carried inside another address: %s", (url, scrubbed) => {
    expect(scrubUrl(url)).toBe(scrubbed);
  });

  it("drops a fragment that carries parameters, and keeps a plain anchor", () => {
    expect(scrubUrl(`${SITE}/auth/reset-password#access_token=a.b.c&type=recovery`)).toBe(`${SITE}/auth/reset-password`);
    expect(scrubUrl(`${SITE}/blog/where-to-go-at-easter#sources`)).toBe(`${SITE}/blog/where-to-go-at-easter#sources`);
  });

  it.each([
    `${SITE}/trips/new?destination=Rome%2C%20Italy&days=4`,
    `${SITE}/blog/shared-expenses-app`,
    `${SITE}/es/trips/0b1f9c3e-1111-4222-8333-944455556666`,
    `${SITE}/where-should-i-go/beach-lover`,
    `${SITE}/?mt_team=1`,
    `${SITE}/auth/login?redirect=%2Ftrips%2F0b1f9c3e-1111-4222-8333-944455556666`,
    `${SITE}/explore?tags=food&budget=balanced&duration_min=3`,
    "",
  ])("leaves an address with no key exactly as it was: %s", (url) => {
    expect(scrubUrl(url)).toBe(url);
  });

  it("gives the same address when run twice", () => {
    const once = scrubUrl(`${SITE}/auth/signup?redirect=${inside(`/day/7f3c/2027-03-25?k=${DAY_KEY}`)}&next=${inside(`/shared/${KEY}`)}`);
    expect(scrubUrl(once)).toBe(once);
  });
});

describe("scrubCapture (PostHog's before_send)", () => {
  it("scrubs every address on the event and on the person properties, and a key written anywhere else", () => {
    const capture = {
      event: "$pageview",
      properties: {
        $current_url: `${SITE}/es/shared/a1B2c3D4e5`,
        $pathname: "/es/shared/a1B2c3D4e5",
        $referrer: `${SITE}/it/invite/Zx9_token-01?token=abc123&lang=it`,
        $session_entry_url: `${SITE}/es/day/7f3c/2027-03-25?k=SIGNED`,
        page_url: `${SITE}/join/K7Q2LM`,
        trip_id: "trip-1",
        note: "/shared/a1B2c3D4e5",
      },
      $set: { $current_url: `${SITE}/shared/a1B2c3D4e5` },
      $set_once: { $initial_current_url: `${SITE}/shared/a1B2c3D4e5`, $initial_pathname: "/shared/a1B2c3D4e5" },
    };
    expect(scrubCapture(capture)).toEqual({
      event: "$pageview",
      properties: {
        $current_url: `${SITE}/es/shared/:token`,
        $pathname: "/es/shared/:token",
        $referrer: `${SITE}/it/invite/:token?lang=it`,
        $session_entry_url: `${SITE}/es/day/7f3c/2027-03-25`,
        page_url: `${SITE}/join/:code`,
        trip_id: "trip-1",
        note: "/shared/:token",
      },
      $set: { $current_url: `${SITE}/shared/:token` },
      $set_once: { $initial_current_url: `${SITE}/shared/:token`, $initial_pathname: "/shared/:token" },
    });
  });

  it("scrubs a clicked link's address, sent as a list of elements or as one line", () => {
    const signUp = `/auth/signup?redirect=${inside(`/shared/${KEY}`)}`;
    const nextDay = `/es/day/7f3c/2027-03-26?k=${DAY_KEY}&slot=d2`;
    const capture = {
      event: "$autocapture",
      properties: {
        $event_type: "click",
        $el_text: `${SITE}/shared/${KEY}`,
        $elements: [
          { tag_name: "a", $el_text: `${SITE}/shared/${KEY}`, attr__href: nextDay, nth_child: 1, nth_of_type: 1 },
          { tag_name: "div", attr__class: "banner", "attr__data-next": signUp, nth_child: 2, nth_of_type: 1 },
        ],
        $elements_chain:
          `a.underline:attr__class="underline"attr__href="${nextDay}"href="${nextDay}"nth-child="2"nth-of-type="2"text="Day 2";` +
          `a:attr__href="${signUp}"href="${signUp}"nth-child="1"nth-of-type="1"text="Open \\"${SITE}/shared/${KEY}\\" now";` +
          `div.banner:attr__class="banner"nth-child="2"nth-of-type="1"`,
      },
    };
    const sent = scrubCapture(capture)!;
    expect(JSON.stringify(sent)).not.toContain(KEY);
    expect(JSON.stringify(sent)).not.toContain(DAY_KEY);
    expect(sent.properties).toEqual({
      $event_type: "click",
      $el_text: `${SITE}/shared/:token`,
      $elements: [
        { tag_name: "a", $el_text: `${SITE}/shared/:token`, attr__href: "/es/day/7f3c/2027-03-26?slot=d2", nth_child: 1, nth_of_type: 1 },
        { tag_name: "div", attr__class: "banner", "attr__data-next": "/auth/signup?redirect=%2Fshared%2F:token", nth_child: 2, nth_of_type: 1 },
      ],
      $elements_chain:
        `a.underline:attr__class="underline"attr__href="/es/day/7f3c/2027-03-26?k=:key&slot=d2"href="/es/day/7f3c/2027-03-26?k=:key&slot=d2"nth-child="2"nth-of-type="2"text="Day 2";` +
        `a:attr__href="/auth/signup?redirect=%2Fshared%2F:token"href="/auth/signup?redirect=%2Fshared%2F:token"nth-child="1"nth-of-type="1"text="Open \\"${SITE}/shared/:token\\" now";` +
        `div.banner:attr__class="banner"nth-child="2"nth-of-type="1"`,
    });
  });

  it("scrubs an address nested inside a property (a web-vitals reading)", () => {
    const page = `${SITE}/es/shared/${KEY}?vote=1`;
    const capture = {
      event: "$web_vitals",
      properties: {
        $current_url: page,
        $web_vitals_LCP_value: 1234.5,
        $web_vitals_LCP_event: {
          name: "LCP",
          value: 1234.5,
          rating: "good",
          $current_url: page,
          navigationURL: `${SITE}/es/day/7f3c/2027-03-25?k=${DAY_KEY}`,
          timestamp: 1,
          attribution: { url: `${SITE}/api/og/trip?token=${KEY}&format=wide`, timeToFirstByte: 80 },
        },
      },
    };
    expect(scrubCapture(capture)!.properties).toEqual({
      $current_url: `${SITE}/es/shared/:token?vote=1`,
      $web_vitals_LCP_value: 1234.5,
      $web_vitals_LCP_event: {
        name: "LCP",
        value: 1234.5,
        rating: "good",
        $current_url: `${SITE}/es/shared/:token?vote=1`,
        navigationURL: `${SITE}/es/day/7f3c/2027-03-25`,
        timestamp: 1,
        attribution: { url: `${SITE}/api/og/trip?format=wide`, timeToFirstByte: 80 },
      },
    });
  });

  it("files a heatmap's points under the scrubbed page address, two links to one page together", () => {
    const capture = {
      event: "$$heatmap",
      properties: {
        $heatmap_data: {
          [`${SITE}/es/shared/${KEY}`]: [{ x: 10, y: 20, target_fixed: false, type: "click" }],
          [`${SITE}/es/trips/new`]: [{ x: 5, y: 6, target_fixed: false, type: "click" }],
          [`${SITE}/es/shared/${OTHER_KEY}`]: [{ x: 1, y: 2, target_fixed: false, type: "mousemove" }],
          [`${SITE}/es/day/7f3c/2027-03-25?k=${DAY_KEY}`]: [{ x: 3, y: 4, target_fixed: false, type: "click" }],
        },
      },
    };
    expect(scrubCapture(capture)!.properties.$heatmap_data).toEqual({
      [`${SITE}/es/shared/:token`]: [
        { x: 10, y: 20, target_fixed: false, type: "click" },
        { x: 1, y: 2, target_fixed: false, type: "mousemove" },
      ],
      [`${SITE}/es/trips/new`]: [{ x: 5, y: 6, target_fixed: false, type: "click" }],
      [`${SITE}/es/day/7f3c/2027-03-25`]: [{ x: 3, y: 4, target_fixed: false, type: "click" }],
    });
  });

  it("scrubs the page address a recording notes on each page change", () => {
    const capture = {
      event: "$snapshot",
      properties: {
        $snapshot_data: [{ type: 4, data: { href: `${SITE}/es/shared/a1B2c3D4e5`, width: 390, height: 844 } }],
      },
    };
    const out = scrubCapture(capture)!;
    const entries = out.properties!.$snapshot_data as Array<{ type: number; data: { href: string } }>;
    expect(entries[0].data).toEqual({ href: `${SITE}/es/shared/:token`, width: 390, height: 844 });
  });

  it("scrubs what a recording notes of a page change inside the app, a request and a console line", () => {
    const capture = {
      event: "$snapshot",
      properties: {
        $snapshot_data: [
          { type: 5, data: { tag: "$url_changed", payload: { href: `${SITE}/es/shared/${KEY}` } } },
          {
            type: 6,
            data: {
              plugin: "rrweb/network@1",
              payload: {
                requests: [
                  { name: `${SITE}/api/shared/${KEY}/votes`, entryType: "resource", duration: 41 },
                  { name: `${SITE}/api/invites/${KEY}`, entryType: "resource", duration: 12 },
                ],
              },
            },
          },
          {
            type: 6,
            data: {
              plugin: "rrweb/console@1",
              payload: {
                level: "error",
                payload: [`"GET ${SITE}/api/plans/${KEY} 404"`],
                trace: [`fetch ${SITE}/day/7f3c/2027-03-25?slot=d1&k=${DAY_KEY} failed`],
              },
            },
          },
        ],
      },
    };
    expect(scrubCapture(capture)!.properties.$snapshot_data).toEqual([
      { type: 5, data: { tag: "$url_changed", payload: { href: `${SITE}/es/shared/:token` } } },
      {
        type: 6,
        data: {
          plugin: "rrweb/network@1",
          payload: {
            requests: [
              { name: `${SITE}/api/shared/:token/votes`, entryType: "resource", duration: 41 },
              { name: `${SITE}/api/invites/:token`, entryType: "resource", duration: 12 },
            ],
          },
        },
      },
      {
        type: 6,
        data: {
          plugin: "rrweb/console@1",
          payload: {
            level: "error",
            payload: [`"GET ${SITE}/api/plans/:token 404"`],
            trace: [`fetch ${SITE}/day/7f3c/2027-03-25?slot=d1&k=:key failed`],
          },
        },
      },
    ]);
  });

  it("leaves a recording's compressed entries byte for byte: rewriting one would break the recording", () => {
    const packed = `\u001f\u008b/shared/${KEY}?k=${DAY_KEY}`;
    const entries = [
      { type: 2, cv: "2024-10", data: packed },
      { type: 3, cv: "2024-10", data: { source: 0, texts: packed, attributes: packed, removes: packed, adds: packed } },
    ];
    const capture = { event: "$snapshot", properties: { $snapshot_data: structuredClone(entries) } };
    expect(scrubCapture(capture)!.properties.$snapshot_data).toEqual(entries);
  });

  it("scrubs a recording handed over as one entry, and steps over an empty one", () => {
    const one = { event: "$snapshot", properties: { $snapshot_data: { type: 4, data: { href: `${SITE}/shared/${KEY}` } } } };
    expect(scrubCapture(one)!.properties.$snapshot_data).toEqual({ type: 4, data: { href: `${SITE}/shared/:token` } });
    const holed = { event: "$snapshot", properties: { $snapshot_data: [null, { type: 4, data: { href: `${SITE}/shared/${KEY}` } }] } };
    expect(scrubCapture(holed)!.properties.$snapshot_data).toEqual([null, { type: 4, data: { href: `${SITE}/shared/:token` } }]);
  });

  it("writes nothing where there is no key: a recording carries the SDK's own settings, not ours to rewrite", () => {
    const settings = Object.freeze({ api_host: "https://eu.i.posthog.com", proxy: Object.freeze({ href: `${SITE}/trips/new?days=4` }) });
    const capture = { event: "$snapshot", properties: { $snapshot_data: [{ type: 5, data: { tag: "$posthog_config", payload: { config: settings } } }] } };
    expect(() => scrubCapture(capture)).not.toThrow();
  });

  it("leaves an event with no key exactly as it was", () => {
    const capture = {
      event: "$autocapture",
      properties: {
        token: "project-key",
        distinct_id: "0199-anon",
        $current_url: `${SITE}/trips/new?destination=Rome%2C%20Italy&days=4`,
        $pathname: "/trips/new",
        $referrer: "https://www.google.com/",
        $el_text: "Plan my trip",
        $elements_chain: 'button.btn:attr__class="btn"attr__type="submit"nth-child="1"nth-of-type="1"text="Plan my trip"',
        $web_vitals_INP_event: { name: "INP", value: 96, $current_url: `${SITE}/trips/new?destination=Rome%2C%20Italy&days=4` },
        $heatmap_data: { [`${SITE}/trips/new`]: [{ x: 1, y: 2, target_fixed: false, type: "click" }] },
        destination: "Rome, Italy",
        photo: "/api/places/photo?name=places%2Fabc&w=600&h=400",
        seen_at: null,
      },
      $set_once: { $initial_referrer: "$direct", $initial_pathname: "/" },
    };
    expect(scrubCapture(structuredClone(capture))).toEqual(capture);
  });

  it("passes a dropped event through", () => {
    expect(scrubCapture(null)).toBeNull();
  });

  it("is what PostHog runs before sending", () => {
    const source = readFileSync("instrumentation-client.ts", "utf8");
    expect(source.match(/before_send: scrubCapture,/g)).toHaveLength(1);
  });
});
