/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Wikimedia allows a client three requests at once and turns one away for now (429) past its rate, naming how long to
 * wait. Nothing more is asked of it until then: a wait of up to five seconds is sat out and the request made once
 * more; a longer one is the answer, as any other error is at once.
 */

const API = "https://www.wikidata.org/w/api.php";
const busy = (retryAfter?: string) => ({ ok: false, status: 429, headers: new Headers(retryAfter ? { "retry-after": retryAfter } : {}), json: async () => ({}) });
const fine = { ok: true, status: 200, headers: new Headers(), json: async () => ({ answer: 1 }) };
const open = () => new AbortController().signal;
let fetchMock: ReturnType<typeof vi.fn>;
let wiki: typeof import("./wikimedia").wiki;

beforeEach(async () => {
  vi.resetModules();
  ({ wiki } = await import("./wikimedia"));
  vi.useFakeTimers();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.useRealTimers());

describe("a request Wikimedia turns away for now", () => {
  it("is made once more after the wait it names", async () => {
    fetchMock.mockResolvedValueOnce(busy("4")).mockResolvedValueOnce(fine);
    const answer = wiki(API, { action: "query" }, open());
    await vi.advanceTimersByTimeAsync(3999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toEqual({ answer: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("waits five seconds when it names no wait", async () => {
    fetchMock.mockResolvedValueOnce(busy()).mockResolvedValueOnce(fine);
    const answer = wiki(API, {}, open());
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toEqual({ answer: 1 });
  });

  it("is the answer at once when the wait is long, and nothing is asked until it is over", async () => {
    fetchMock.mockResolvedValueOnce(busy("30")).mockResolvedValue(fine);
    await expect(wiki(API, {}, open())).rejects.toMatchObject({ message: "www.wikidata.org answered 429, for 30 s", waitMs: 30_000 });
    await expect(wiki("https://commons.wikimedia.org/w/api.php", {}, open())).rejects.toThrow("commons.wikimedia.org answered 429");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await wiki(API, {}, open())).toEqual({ answer: 1 });
  });

  it("holds the requests after it for the same wait", async () => {
    fetchMock.mockResolvedValueOnce(busy("2")).mockResolvedValue(fine);
    const first = wiki(API, {}, open());
    await vi.advanceTimersByTimeAsync(500);
    const second = wiki(API, {}, open());
    await vi.advanceTimersByTimeAsync(1499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await Promise.all([first, second])).toEqual([{ answer: 1 }, { answer: 1 }]);
  });

  it("answers with the second 429", async () => {
    fetchMock.mockResolvedValue(busy("1"));
    const failed = expect(wiki(API, {}, open())).rejects.toMatchObject({ message: "www.wikidata.org answered 429, for 1 s", waitMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is not made again after any other error", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, headers: new Headers(), json: async () => ({}) });
    await expect(wiki(API, {}, open())).rejects.toThrow("www.wikidata.org answered 503");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops waiting when the lookup is called off", async () => {
    fetchMock.mockResolvedValueOnce(busy("1")).mockResolvedValueOnce(fine);
    const controller = new AbortController();
    const stopped = expect(wiki(API, {}, controller.signal)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await stopped;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("requests to Wikimedia", () => {
  it("run three at once, the others in the order they came", async () => {
    const answers: ((r: typeof fine) => void)[] = [];
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const all = [1, 2, 3, 4, 5].map((n) => wiki(API, { n }, open()));
    await vi.advanceTimersByTimeAsync(0);
    const asked = () => fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get("n"));
    expect(asked()).toEqual(["1", "2", "3"]);
    answers[1](fine);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked()).toEqual(["1", "2", "3", "4"]);
    answers[0](fine);
    await vi.advanceTimersByTimeAsync(0);
    for (const i of [2, 3, 4]) answers[i](fine);
    expect(await Promise.all(all)).toHaveLength(5);
  });

  it("free their place when they fail", async () => {
    fetchMock.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down")).mockResolvedValue(fine);
    await Promise.all([1, 2, 3].map(() => expect(wiki(API, {}, open())).rejects.toThrow("down")));
    expect(await wiki(API, {}, open())).toEqual({ answer: 1 });
  });
});

describe("commonsFiles", () => {
  it("marks a work Commons files as old, or dates before places looked as they do now", async () => {
    const { commonsFiles } = await import("./wikimedia");
    const pages = [
      ["Engraving.jpg", { Categories: { value: "19th-century prints|PD-old-70-expired|CC-PD-Mark" } }],
      ["Painting copy.jpg", { Categories: { value: "PD-Art (PD-old-100-expired)" } }],
      ["Old photo.jpg", { DateTimeOriginal: { value: "<time>circa 1899</time>" } }],
      ["Film photo.jpg", { DateTimeOriginal: { value: "1979-07-01" } }],
      ["Eighties.jpg", { DateTimeOriginal: { value: "1980-07-01" } }],
      ["Today.jpg", { DateTimeOriginal: { value: "2014-08-11 19:12:01" }, Categories: { value: "Old towns|PD-self" } }],
      ["Restored.jpg", { DateTimeOriginal: { value: "2014-05-01 (built 1904)" } }],
      ["Undated.jpg", {}],
    ] as const;
    fetchMock.mockResolvedValue({
      ...fine,
      json: async () => ({ query: { pages: pages.map(([name, extmetadata]) => ({ title: `File:${name}`, imageinfo: [{ width: 3000, height: 2000, mime: "image/jpeg", extmetadata }] })) } }),
    });
    const got = await commonsFiles(pages.map(([name]) => name), open());
    expect(got.filter((f) => f.old).map((f) => f.name)).toEqual(["Engraving.jpg", "Painting copy.jpg", "Old photo.jpg", "Film photo.jpg"]);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("iiextmetadatafilter")).toBe("LicenseShortName|Artist|Restrictions|Categories|DateTimeOriginal");
  });
});

describe("searchPhotos", () => {
  it("asks Commons for photos, and gives them in the search's order", async () => {
    const { searchPhotos } = await import("./wikimedia");
    const page = (title: string, index: number) => ({
      title: `File:${title}`,
      index,
      imageinfo: [{ width: 3000, height: 2000, mime: "image/jpeg", extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "A Photographer" } } }],
    });
    fetchMock.mockResolvedValue({ ...fine, json: async () => ({ query: { pages: [page("Second.jpg", 2), { title: "File:Gone.jpg", index: 3 }, page("First.jpg", 1)] } }) });
    expect(await searchPhotos("haswbstatement:P180=Q83125", 20, open())).toEqual(
      ["First.jpg", "Second.jpg"].map((name) => ({ name, width: 3000, height: 2000, mime: "image/jpeg", license: "CC BY-SA 4.0", artist: "A Photographer", restrictions: "" })),
    );
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.hostname).toBe("commons.wikimedia.org");
    expect(url.searchParams.get("gsrsearch")).toBe("haswbstatement:P180=Q83125 filemime:image/jpeg");
    expect(url.searchParams.get("gsrnamespace")).toBe("6");
    expect(url.searchParams.get("gsrlimit")).toBe("20");
  });

  it("finds none when the search finds none", async () => {
    const { searchPhotos } = await import("./wikimedia");
    fetchMock.mockResolvedValue({ ...fine, json: async () => ({}) });
    expect(await searchPhotos("haswbstatement:P180=Q1", 20, open())).toEqual([]);
  });
});
