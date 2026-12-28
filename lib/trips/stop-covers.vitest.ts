// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A public trip whose stored cover can't show takes the photo of a sight from its own first days. */

const db = vi.hoisted(() => ({ rows: [] as unknown[], error: null as { message: string } | null, asked: [] as unknown[][] }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: (columns: string) => ({
        in: (column: string, ids: string[]) => ({
          eq: async (field: string, value: string) => {
            db.asked.push([table, columns, column, ids, field, value]);
            return { data: db.error ? null : db.rows, error: db.error };
          },
        }),
      }),
    }),
  }),
}));

const { withStopCovers } = await import("./stop-covers");
const photo = (license: string) => `/api/images/wikimedia/0123456789abcdef0123-500.jpg?a=X&l=${license}&f=Tower.jpg`;
const card = (id: string, coverImage: string | null = null) => ({ id, coverImage, title: id });
const tower = (image_url: string) => [{ name: "Belém Tower", type: "attraction", image_url }];

beforeEach(() => {
  db.rows = [];
  db.error = null;
  db.asked = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("withStopCovers", () => {
  it("reads nothing when every card has a cover", async () => {
    const cards = [card("a", "/images/a.jpg")];
    expect(await withStopCovers(cards)).toEqual(cards);
    expect(db.asked).toEqual([]);
  });

  it("gives a bare card a sight's photo with its credit, from the first three days, and leaves the others", async () => {
    db.rows = [{ id: "b", day1: null, day2: [], day3: tower(photo("CC+BY-SA+4.0")) }];
    const [a, b, c] = await withStopCovers([card("a", "/images/a.jpg"), card("b"), card("c")]);
    expect(a.coverImage).toBe("/images/a.jpg");
    expect(b.coverImage).toContain("a=X&l=CC+BY-SA+4.0&f=Tower.jpg");
    expect(c.coverImage).toBeNull();
    expect(db.asked).toEqual([["trips", expect.any(String), "id", ["b", "c"], "visibility", "public"]]);
  });

  it("takes no photo the site can't credit", async () => {
    db.rows = [{ id: "b", day1: tower(photo("CC+BY-SA+3.0")), day2: tower("https://images.pexels.com/photos/1/a.jpeg"), day3: null }];
    expect((await withStopCovers([card("b")]))[0].coverImage).toBeNull();
  });

  it("leaves the gradient when the read fails", async () => {
    db.error = { message: "read failed" };
    expect(await withStopCovers([card("b")])).toEqual([card("b")]);
  });
});
