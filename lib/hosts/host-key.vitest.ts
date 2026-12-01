import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { HOST_KEY, HOST_TAG, hostTag, makeHostKey, readHostTag } from "./host-key";

/** A host's key stays with the host; the guest link carries only its tag, which can't be turned back into it. */

describe("makeHostKey", () => {
  it("makes 16 letters and digits from random bytes", () => {
    const key = makeHostKey((count) => Uint8Array.from({ length: count }, (_, i) => i * 7));
    expect(key).toMatch(HOST_KEY);
    // Bytes 0, 7, 14 ... 105, each taken modulo 36.
    expect(key).toBe("07elsz6dkry5cjqx");
  });

  it("makes a different key each time from the browser's random numbers", () => {
    const keys = new Set(Array.from({ length: 20 }, () => makeHostKey()));
    expect(keys.size).toBe(20);
    for (const key of keys) expect(key).toMatch(HOST_KEY);
  });
});

describe("hostTag", () => {
  it("is the first 8 bytes of the key's SHA-256, as letters and digits", async () => {
    const key = "abcdefghijklmnop";
    const digest = createHash("sha256").update(key).digest();
    const expected = Array.from(digest.subarray(0, 8), (byte) => "0123456789abcdefghijklmnopqrstuvwxyz"[byte % 36]).join("");
    expect(await hostTag(key)).toBe(expected);
    expect(await hostTag(key)).toMatch(HOST_TAG);
  });

  it("differs between keys", async () => {
    expect(await hostTag("abcdefghijklmnop")).not.toBe(await hostTag("abcdefghijklmnoq"));
  });
});

describe("readHostTag", () => {
  it.each([
    ["a1b2c3d4", "a1b2c3d4"],
    [["a1b2c3d4", "zzzzzzzz"], "a1b2c3d4"],
    ["A1B2C3D4", null],
    ["a1b2c3d", null],
    ["a1b2c3d4e", null],
    ["a1b2-3d4", null],
    [undefined, null],
    [42, null],
  ])("%s -> %s", (value, tag) => {
    expect(readHostTag(value)).toBe(tag);
  });
});
