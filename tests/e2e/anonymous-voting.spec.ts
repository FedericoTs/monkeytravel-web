import { test, expect, request as pwRequest } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { serviceDb } from "./env";

/**
 * A friend's vote on a shared trip, through the real routes and database: it
 * is counted once, it is that browser's own on the next read and nobody
 * else's, a second vote replaces the first, and a vote taken back is gone.
 * The routes' unit tests answer for the database themselves, so only this
 * meets the rule that keeps one vote per browser and activity.
 *
 * The fixture trip's owner makes the share link. Skipped without the fixtures:
 *   KEY_FLOWS_AUTH_STATE   storageState for the fixture trip's owner
 *   KEY_FLOWS_TRIP_ID      the fixture trip
 */

const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;
const TRIP_ID = process.env.KEY_FLOWS_TRIP_ID;

// Activities of this spec's own, so its votes never meet another spec's.
const ACTIVITY_PREFIX = "e2e-anon-vote-";
const newActivityId = () => `${ACTIVITY_PREFIX}${randomUUID()}`;

test.describe("anonymous voting on shared trips", () => {
  test.skip(!AUTH_STATE || !TRIP_ID, "set KEY_FLOWS_AUTH_STATE and KEY_FLOWS_TRIP_ID");

  let token = "";

  test.beforeAll(async () => {
    const owner = await pwRequest.newContext({
      storageState: AUTH_STATE,
      baseURL: test.info().project.use.baseURL,
    });
    try {
      const res = await owner.post(`/api/trips/${TRIP_ID}/share`);
      expect(res.status(), "share mint failed").toBe(200);
      const body = await res.json();
      token = (body.data ?? body).shareToken;
    } finally {
      await owner.dispose();
    }
    expect(token, "no shareToken returned").toBeTruthy();
  });

  test.afterAll(async () => {
    const db = await serviceDb();
    const { error } = await db
      .from("anonymous_activity_votes")
      .delete()
      .eq("trip_id", TRIP_ID!)
      .like("activity_id", `${ACTIVITY_PREFIX}%`);
    expect(error?.message ?? null, "this run's votes are still on the fixture trip").toBeNull();
  });

  test("a vote is counted, and is that browser's own on the next read", async ({ request }) => {
    const activity = newActivityId();
    const cast = await request.post(`/api/shared/${token}/vote`, {
      data: { activity_id: activity, vote_type: "up", display_name: "E2E Friend" },
    });
    expect(cast.status(), (await cast.text()).slice(0, 200)).toBe(200);
    expect(await cast.json()).toMatchObject({ activity_id: activity, up: 1, down: 0, myVote: "up" });

    const mine = await (await request.get(`/api/shared/${token}/votes`)).json();
    expect(mine.tallies[activity]).toEqual({ up: 1, down: 0 });
    expect(mine.myVotes[activity]).toBe("up");

    // Another browser sees the count, and no vote of its own.
    const other = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const theirs = await (await other.get(`/api/shared/${token}/votes`)).json();
      expect(theirs.tallies[activity]).toEqual({ up: 1, down: 0 });
      expect(theirs.myVotes[activity]).toBeUndefined();
    } finally {
      await other.dispose();
    }
  });

  test("a second vote replaces the first, counted once", async ({ request }) => {
    const activity = newActivityId();
    const up = await request.post(`/api/shared/${token}/vote`, {
      data: { activity_id: activity, vote_type: "up" },
    });
    expect(up.status()).toBe(200);

    const down = await request.post(`/api/shared/${token}/vote`, {
      data: { activity_id: activity, vote_type: "down" },
    });
    expect(down.status()).toBe(200);
    expect(await down.json()).toMatchObject({ up: 0, down: 1, myVote: "down" });
  });

  test("re-voting with vote_type:null removes the vote", async ({ request }) => {
    const activity = newActivityId();
    const up = await request.post(`/api/shared/${token}/vote`, {
      data: { activity_id: activity, vote_type: "up" },
    });
    expect(up.status()).toBe(200);

    const remove = await request.post(`/api/shared/${token}/vote`, {
      data: { activity_id: activity, vote_type: null },
    });
    expect(remove.status()).toBe(200);
    expect(await remove.json()).toMatchObject({ up: 0, down: 0, myVote: null });

    const after = await (await request.get(`/api/shared/${token}/votes`)).json();
    expect(after.tallies[activity]).toBeUndefined();
    expect(after.myVotes[activity]).toBeUndefined();
  });

  test("a share link that doesn't exist takes no vote and shows none", async ({ request }) => {
    const nowhere = "00000000-0000-0000-0000-000000000000";
    const vote = await request.post(`/api/shared/${nowhere}/vote`, {
      data: { activity_id: "x", vote_type: "up" },
    });
    expect(vote.status()).toBe(404);
    expect((await request.get(`/api/shared/${nowhere}/votes`)).status()).toBe(404);
  });
});
