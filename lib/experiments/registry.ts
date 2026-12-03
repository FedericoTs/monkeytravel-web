/**
 * The experiments the app runs with its own draw. Each has its arms (the first is today's experience, the control),
 * when the draw starts, and the day by which it must be read and decided: a test fails after that day, so none runs
 * on unread. The draw (assign.ts), the record of which arm a visitor saw (exposure.ts, the experiment_exposures
 * table) and the PostHog property follow the same rules for every experiment.
 */
export interface Experiment {
  /** Lower case, digits and underscores: the table checks it. */
  key: string;
  /** The control first. */
  arms: readonly [string, string, ...string[]];
  /** When the draw starts (UTC ms). Before it, everyone sees the control and nothing is counted. */
  starts: number;
  /** YYYY-MM-DD: read and decide it by then. */
  reviewBy: string;
}

/**
 * Step 2 starts with the two styles travellers most often choose for the kind of place and company, never empty,
 * and a tap adds to them ("data"), or as today with the season's suggestions, which a tap replaces ("season").
 */
export const STEP2_DEFAULT = {
  key: "step2_default",
  arms: ["season", "data"],
  starts: Date.UTC(2026, 10, 30),
  reviewBy: "2026-12-22",
} as const satisfies Experiment;

/**
 * What a signed-out planner is told about keeping a plan: as today, the box's sentence naming the two ways in
 * ("words"), or what an account gives on the trip and before it ("benefits"): said at the end of the plan, with a
 * way to save, and in the box in the same space. Counted from the plan on screen, where the arms first differ.
 */
export const SAVE_BOX_BENEFITS = {
  key: "save_box_benefits",
  arms: ["words", "benefits"],
  starts: Date.UTC(2026, 10, 26, 20, 0),
  reviewBy: "2027-01-12",
} as const satisfies Experiment;

/**
 * How a phone reads a plan: as today, a tall card for every stop with its picture, description, address and
 * buttons ("cards"), or the days in a row to jump between and every stop a short row that opens its sheet, with
 * the assistant after the first day ("rows"). Counted from the plan on a phone's screen, where the arms differ.
 */
export const PHONE_PLAN_ROWS = {
  key: "phone_plan_rows",
  arms: ["cards", "rows"],
  starts: Date.UTC(2026, 10, 29, 0, 0),
  reviewBy: "2026-12-20",
} as const satisfies Experiment;

/**
 * What a signed-out planner sharing a plan is offered: as today, the link and the ways to send it ("none"), or also
 * the way to the trip's story for friends who aren't coming, a guess they can play ("story"). Counted when the
 * share's panel shows a link, where the arms first differ.
 */
export const STORY_WAY_IN = {
  key: "story_way_in",
  arms: ["none", "story"],
  starts: Date.UTC(2026, 10, 28, 20, 0),
  reviewBy: "2027-01-09",
} as const satisfies Experiment;

/**
 * How a long trip to one place is written (lib/ai/plan-engine.ts): as today, an outline and the days written in parts,
 * mended after ("parts"), or the outline and each day's facts, the day put in time by code ("facts"). Counted when such
 * a trip is sent to be planned, where the arms first differ.
 */
export const PLAN_ENGINE = {
  key: "plan_engine",
  arms: ["parts", "facts"],
  starts: Date.UTC(2026, 11, 2, 12, 0),
  reviewBy: "2026-12-23",
} as const satisfies Experiment;

/**
 * What a signed-out planner's main button does once their plan can be kept by link: as today, Save, which asks them
 * to sign in ("save"), or "Email me this plan", the address card with its reminder offer, with saving to an account a
 * quiet action beside it ("email"). Counted when the plan can be emailed, where the arms first differ. Replaces
 * save_box_benefits on the same screen: never two draws on one step.
 */
export const PLAN_EMAIL_FIRST = {
  key: "plan_email_first",
  arms: ["save", "email"],
  starts: Date.UTC(2026, 11, 3, 0, 0),
  reviewBy: "2026-12-21",
} as const satisfies Experiment;

export const EXPERIMENTS: readonly Experiment[] = [STEP2_DEFAULT, SAVE_BOX_BENEFITS, PHONE_PLAN_ROWS, STORY_WAY_IN, PLAN_ENGINE, PLAN_EMAIL_FIRST];

export function experimentByKey(key: string): Experiment | undefined {
  return EXPERIMENTS.find((experiment) => experiment.key === key);
}
