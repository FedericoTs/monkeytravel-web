import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { randomBytes, randomUUID } from "crypto";
import { scrubSentryEvent } from "./sentry-scrub";

/**
 * What Sentry gets with an error, or a sampled request, on a page whose address
 * works as a key: everything that tells the page, without the key. The keys are
 * made for each run, as a link's are: a key written in the code reads as a
 * leaked one to the secret scan.
 */
const KEY = randomUUID();
const DAY_KEY = `1900000000.${randomBytes(16).toString("base64url")}`;
const FRAME = "app:///_next/static/chunks/app/[locale]/shared/[token]/page-1a2b.js";

describe("an error on a shared trip's page, for Sentry", () => {
  const event = () => ({
    message: `Failed to load /api/plans/${KEY}`,
    logentry: { message: `Could not open /shared/${KEY}`, params: [] as string[] },
    transaction: "/:locale/shared/:token",
    request: {
      url: `https://monkeytravel.app/es/shared/${KEY}?vote=1`,
      query_string: "vote=1",
      headers: { Referer: `https://monkeytravel.app/es/day/7f3c/2027-03-26?k=${DAY_KEY}&slot=d2`, "User-Agent": "Mozilla/5.0" },
    },
    exception: { values: [{ type: "TypeError", value: `fetch /api/invites/${KEY} failed`, stacktrace: { frames: [{ filename: FRAME, lineno: 1 }] } }] },
    breadcrumbs: [
      { category: "navigation", data: { from: `/es/shared/${KEY}`, to: `/es/day/7f3c/2027-03-26?k=${DAY_KEY}` } },
      { category: "fetch", data: { url: `/api/plans/${KEY}`, method: "GET", status_code: 404 } },
      { category: "console", message: `opened https://monkeytravel.app/join/ABC123` },
    ],
    tags: { url: `https://monkeytravel.app/es/shared/${KEY}` },
    extra: { page: `/invite/${KEY}` },
    contexts: { trace: { data: { "url.full": `https://monkeytravel.app/api/plans/${KEY}` } } },
  });

  it("holds no key anywhere", () => {
    const sent = JSON.stringify(scrubSentryEvent(event()));
    expect(sent).not.toContain(KEY);
    expect(sent).not.toContain(DAY_KEY);
    expect(sent).not.toContain("ABC123");
  });

  it("still tells the page, the request and what went wrong", () => {
    const sent = scrubSentryEvent(event());
    expect(sent.request.url).toBe("https://monkeytravel.app/es/shared/:token?vote=1");
    expect(sent.request.query_string).toBe("vote=1");
    expect(sent.request.headers).toEqual({ Referer: "https://monkeytravel.app/es/day/7f3c/2027-03-26?k=:key&slot=d2", "User-Agent": "Mozilla/5.0" });
    expect(sent.message).toBe("Failed to load /api/plans/:token");
    expect(sent.logentry.message).toBe("Could not open /shared/:token");
    expect(sent.exception.values[0].value).toBe("fetch /api/invites/:token failed");
    expect(sent.breadcrumbs[0].data).toEqual({ from: "/es/shared/:token", to: "/es/day/7f3c/2027-03-26?k=:key" });
    expect(sent.breadcrumbs[1].data).toEqual({ url: "/api/plans/:token", method: "GET", status_code: 404 });
    expect(sent.tags.url).toBe("https://monkeytravel.app/es/shared/:token");
    expect(sent.extra.page).toBe("/invite/:token");
    expect(sent.contexts.trace.data["url.full"]).toBe("https://monkeytravel.app/api/plans/:token");
    expect(sent.transaction).toBe("/:locale/shared/:token");
  });

  it("leaves the stack frames, which name the build's own files and find the source maps", () => {
    expect(scrubSentryEvent(event()).exception.values[0].stacktrace.frames[0].filename).toBe(FRAME);
  });

  it("drops a key from a query kept in any of its forms, and one carried inside another address", () => {
    const query = (query_string: string | Array<[string, string]> | Record<string, string>) => scrubSentryEvent({ request: { query_string } }).request.query_string;
    expect(query(`k=${DAY_KEY}&slot=d2`)).toBe("slot=d2");
    expect(query(`token=${KEY}`)).toBe("");
    expect(query([["k", DAY_KEY], ["slot", "d2"], ["redirect", `/shared/${KEY}`]])).toEqual([["slot", "d2"], ["redirect", "/shared/:token"]]);
    expect(query({ t: KEY, redirect: `%2Fshared%2F${KEY}`, lang: "es" })).toEqual({ redirect: "%2Fshared%2F:token", lang: "es" });
  });

  it("has the key replaced in a sampled request's spans", () => {
    const sent = scrubSentryEvent({
      transaction: `GET /api/plans/${KEY}`,
      request: { url: `https://monkeytravel.app/api/plans/${KEY}` },
      spans: [{ description: `GET https://monkeytravel.app/api/plans/${KEY}`, data: { "http.url": `https://monkeytravel.app/api/plans/${KEY}` } }],
    });
    expect(JSON.stringify(sent)).not.toContain(KEY);
    expect(sent.transaction).toBe("GET /api/plans/:token");
  });

  it("leaves an error with no key in it as it was", () => {
    const plain = { message: "Request failed", request: { url: "https://monkeytravel.app/es/trips/new?destination=Rome", query_string: "destination=Rome" }, breadcrumbs: [{ data: { url: "/api/places?q=Rome" } }] };
    expect(scrubSentryEvent(structuredClone(plain))).toEqual(plain);
  });
});

describe("where the app sends to Sentry", () => {
  it("runs it before every error and every sampled request leaves, in the browser, on the server and at the edge", () => {
    expect(readFileSync("instrumentation-client.ts", "utf8")).toMatch(/return scrubSentryEvent\(event\);\s*\},/);
    const server = readFileSync("sentry.server.config.ts", "utf8");
    const serverBeforeSend = server.slice(server.indexOf("beforeSend(event, hint) {"), server.indexOf("beforeSendTransaction("));
    expect(serverBeforeSend).toMatch(/^\s*scrubSentryEvent\(event\);/m);
    expect(server).toMatch(/beforeSendTransaction\(event\) \{\s*return scrubSentryEvent\(event\);/);
    const edge = readFileSync("sentry.edge.config.ts", "utf8");
    expect(edge).toMatch(/beforeSend\(event\) \{\s*return scrubSentryEvent\(event\);/);
    expect(edge).toMatch(/beforeSendTransaction\(event\) \{\s*return scrubSentryEvent\(event\);/);
  });
});
