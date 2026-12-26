import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stepTimes } from "./step-times";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-05-01T10:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the times of a plan's steps", () => {
  it("notes each step as the plan gets past it, from the request's start", () => {
    const steps = stepTimes(Date.now() - 4000);
    steps.done("model");
    vi.advanceTimersByTime(1500);
    steps.done("closing_days");
    expect(steps.ms()).toEqual({ model: 4000, closing_days: 5500 });
  });

  it("notes a question asked meanwhile as its answer comes, and gives the answer back", async () => {
    const steps = stepTimes(Date.now());
    const asked = steps.answered("dinners", new Promise<string>((resolve) => setTimeout(() => resolve("Tascantiga"), 2500)));
    vi.advanceTimersByTime(1000);
    steps.done("closing_days");
    expect(steps.ms()).toEqual({ closing_days: 1000 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(await asked).toBe("Tascantiga");
    expect(steps.ms()).toEqual({ closing_days: 1000, dinners: 2500 });
  });

  it("notes a question that fails too, and passes its failure on", async () => {
    const steps = stepTimes(Date.now());
    const asked = steps.answered("sights", new Promise((_, reject) => setTimeout(() => reject(new Error("out of time")), 800)));
    const failed = expect(asked).rejects.toThrow("out of time");
    await vi.advanceTimersByTimeAsync(800);
    await failed;
    expect(steps.ms()).toEqual({ sights: 800 });
  });

  it("gives a copy: a later step doesn't change times already read", () => {
    const steps = stepTimes(Date.now());
    steps.done("model");
    const read = steps.ms();
    vi.advanceTimersByTime(300);
    steps.done("photos");
    expect(read).toEqual({ model: 0 });
  });
});
