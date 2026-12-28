/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A Wikimedia photo comes from Commons, by the file name in the URL's credit, with
 * a cache header the CDN keeps for a year. A stored copy stands in when Commons
 * can't serve it, and otherwise it asks again: Commons limits a burst of fresh photos
 * for a moment. Failing is never cached for long, and only a known file is fetched.
 */

const s = vi.hoisted(() => ({ downloads: [] as string[], stored: true, allowed: true }));
vi.mock("@/lib/supabase/cache-admin", () => ({
  cacheAdminDb: () => ({
    storage: {
      from: () => ({
        download: async (path: string) => {
          s.downloads.push(path);
          return s.stored ? { data: new Blob([new Uint8Array([0xee, 0xee])]), error: null } : { data: null, error: { message: "Object not found" } };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/api/rate-limit", () => ({
  createRateLimiter: () => ({ check: async () => ({ allowed: s.allowed }) }),
}));
// The real list names its authors by a fingerprint; this one stands in for them.
vi.mock("@/lib/images/wikimedia-credit", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/lib/images/wikimedia-credit")>();
  return { ...m, withdrawnStandIn: (id: string, author: string) => m.withdrawnStandIn(id, author, new Set([m.authorKey("Withdrawn Author")])) };
});

const { commonsPhotoId } = await import("@/lib/images/wikimedia");
const { GET } = await import("./route");

const NAME = "Valletta St Johns square Malta 2014 3.jpg";
const ID = commonsPhotoId(NAME);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff]);

const get = (file: string, query = `?a=Karelj&l=Public+domain&f=${encodeURIComponent(NAME)}`) =>
  GET(new NextRequest(`https://monkeytravel.app/api/images/wikimedia/${file}${query}`), { params: Promise.resolve({ file }) });

const commons = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const answers = (status: number, type = "image/jpeg") =>
  commons.mockResolvedValue(new Response(status === 200 ? JPEG : "no", { status, headers: { "content-type": type } }));

beforeEach(() => {
  s.downloads.length = 0;
  s.stored = true;
  s.allowed = true;
  commons.mockReset();
  answers(200);
  vi.stubGlobal("fetch", commons);
  vi.spyOn(console, "error").mockImplementation(() => {});
  // The waits between attempts pass quickly.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 500 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /api/images/wikimedia/[file]", () => {
  it("serves the photo from Commons for the CDN to keep, without reading storage", async () => {
    const res = await get(`${ID}-1920.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toContain("s-maxage=31536000");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect(s.downloads).toEqual([]);
  });

  it("asks Commons for that file at that width, saying who's asking", async () => {
    await get(`${ID}-500.jpg`);
    const [url, init] = commons.mock.calls[0];
    expect(url).toBe("https://commons.wikimedia.org/wiki/Special:FilePath/Valletta_St_Johns_square_Malta_2014_3.jpg?width=500");
    expect(new Headers(init?.headers).get("user-agent")).toContain("MonkeyTravel");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("answers 404 for anything else, without reading storage or asking Commons", async () => {
    for (const file of ["../outside.jpg", `${ID}-800.jpg`, `${ID}-1920.png`, "x.jpg", `${ID}1-500.jpg`]) {
      expect((await get(file)).status, file).toBe(404);
    }
    expect(s.downloads).toEqual([]);
    expect(commons).not.toHaveBeenCalled();
  });

  it("doesn't ask Commons with another file's name: the stored copy answers", async () => {
    const res = await get(`${ID}-500.jpg`, "?a=X&l=CC0&f=Some+other+photo.jpg");
    expect(commons).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0xee, 0xee]));
    expect(s.downloads).toEqual([`wikimedia/${ID}-500.jpg`]);
  });

  it.each([
    ["refuses", () => answers(429)],
    ["fails", () => answers(500)],
    ["no longer has the file", () => answers(404)],
    ["answers with a page, not a photo", () => answers(200, "text/html")],
    ["can't be reached", () => commons.mockRejectedValue(new Error("timeout"))],
  ])("serves the stored copy when Commons %s", async (_name, setUp) => {
    setUp();
    const res = await get(`${ID}-960.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=31536000");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0xee, 0xee]));
  });

  it("answers 404, briefly cached, when Commons doesn't have it and nothing is stored", async () => {
    s.stored = false;
    answers(404);
    const res = await get(`${ID}-330.jpg`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
  });

  it.each([
    ["refuses", () => answers(429)],
    ["can't be reached", () => commons.mockRejectedValue(new Error("timeout"))],
  ])("keeps nothing in the CDN, and says so in the logs, when Commons %s and nothing is stored", async (_name, setUp) => {
    s.stored = false;
    setUp();
    const res = await get(`${ID}-330.jpg`);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(console.error).toHaveBeenCalled();
  });

  describe("when Commons limits a burst and nothing is stored", () => {
    const limited = () => new Response("no", { status: 429, headers: { "content-type": "text/plain" } });
    const served = () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });

    beforeEach(() => {
      s.stored = false;
    });

    it("asks again after a moment, and the CDN keeps the photo", async () => {
      commons.mockReset();
      commons.mockResolvedValueOnce(limited()).mockResolvedValueOnce(served());
      const res = await get(`${ID}-500.jpg`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("s-maxage=31536000");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
      expect(commons).toHaveBeenCalledTimes(2);
      expect(console.error).not.toHaveBeenCalled();
    });

    it("gives it a third try, further apart", async () => {
      const waits = vi.spyOn(globalThis, "setTimeout");
      commons.mockReset();
      commons.mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited()).mockResolvedValueOnce(served());
      expect((await get(`${ID}-500.jpg`)).status).toBe(200);
      expect(commons).toHaveBeenCalledTimes(3);
      expect(waits.mock.calls.map((call) => call[1])).toEqual([700, 2000]);
    });

    it("asks again after a connection that failed", async () => {
      commons.mockReset();
      commons.mockRejectedValueOnce(new Error("reset")).mockResolvedValueOnce(served());
      expect((await get(`${ID}-500.jpg`)).status).toBe(200);
    });

    it("stops after three tries, and the logs say what Commons answered", async () => {
      commons.mockReset();
      commons.mockImplementation(async () => limited());
      const res = await get(`${ID}-500.jpg`);
      expect(res.status).toBe(503);
      expect(commons).toHaveBeenCalledTimes(3);
      expect(s.downloads).toEqual([`wikimedia/${ID}-500.jpg`]);
      expect(vi.mocked(console.error).mock.calls[0][0]).toContain("429");
    });

    it("doesn't ask again when Commons doesn't have the file", async () => {
      answers(404);
      expect((await get(`${ID}-500.jpg`)).status).toBe(404);
      expect(commons).toHaveBeenCalledTimes(1);
    });

    it("doesn't ask at all with another file's name", async () => {
      expect((await get(`${ID}-500.jpg`, "?f=Some+other+photo.jpg")).status).toBe(404);
      expect(commons).not.toHaveBeenCalled();
    });
  });

  it("answers from a stored copy at once when Commons limits a burst, without asking again", async () => {
    commons.mockReset();
    commons.mockImplementation(async () => new Response("no", { status: 429 }));
    const res = await get(`${ID}-500.jpg`);
    expect(res.status).toBe(200);
    expect(commons).toHaveBeenCalledTimes(1);
  });

  it("stops one address asking for too many, before asking Commons", async () => {
    s.allowed = false;
    const res = await get(`${ID}-500.jpg`);
    expect(res.status).toBe(429);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(commons).not.toHaveBeenCalled();
    expect(s.downloads).toEqual([]);
  });
});

describe("GET /api/images/wikimedia/[file], for a photo the site no longer shows", () => {
  const LISBON = "5aaefd053513ea3039ee";
  const LOCAL = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);

  it("serves the licensed local photo in its place, from this site, never from Commons or storage", async () => {
    commons.mockResolvedValue(new Response(LOCAL, { status: 200, headers: { "content-type": "image/jpeg" } }));
    const res = await get(`${LISBON}-1920.jpg`, "?a=Someone&l=CC+BY-SA+2.0&f=Some.jpg");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(LOCAL);
    expect(commons.mock.calls.map(([url]) => String(url))).toEqual(["https://monkeytravel.app/images/destinations/lisbon.jpg"]);
    expect(s.downloads).toEqual([]);
  });

  it("serves nothing for one without a local photo, or when that photo can't be read", async () => {
    const res = await get("aa88985714eee8246b9d-960.jpg", "");
    expect(res.status).toBe(404);
    expect(commons).not.toHaveBeenCalled();
    expect(s.downloads).toEqual([]);
    answers(500);
    expect((await get(`${LISBON}-960.jpg`, "")).status).toBe(404);
    expect(s.downloads).toEqual([]);
  });

  it.each([
    ["no credit", ""],
    ["no file name", "?a=Karelj&l=CC0"],
    ["the licence left out", `?a=Karelj&f=${encodeURIComponent(NAME)}`],
    ["an older licence", `?a=Karelj&l=CC+BY-SA+3.0&f=${encodeURIComponent(NAME)}`],
    ["no author under a licence that asks for one", `?a=&l=CC+BY-SA+4.0&f=${encodeURIComponent(NAME)}`],
  ])("serves nothing for a photo with %s, from Commons or storage", async (_name, query) => {
    expect((await get(`${ID}-500.jpg`, query)).status).toBe(404);
    expect(commons).not.toHaveBeenCalled();
    expect(s.downloads).toEqual([]);
  });

  it("serves nothing for a photo by an author whose photos it no longer shows", async () => {
    const res = await get(`${ID}-1920.jpg`, `?a=Withdrawn+Author&l=CC+BY+4.0&f=${encodeURIComponent(NAME)}`);
    expect(res.status).toBe(404);
    expect(commons).not.toHaveBeenCalled();
    expect(s.downloads).toEqual([]);
  });
});
