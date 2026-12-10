/**
 * When each step of making a plan was done, in milliseconds since the request began, for its log row (steps_ms). A
 * step is noted as the plan gets past it; a question asked together with others, as its own answer comes, so the one
 * the plan waited on shows. A long gap before a step's time is time the plan spent waiting on that step.
 */
export interface StepTimes {
  /** The plan is past this step now. */
  done(step: string): void;
  /** The question's answer, noting when it comes (or the question fails). */
  answered<T>(step: string, asked: Promise<T>): Promise<T>;
  /** Each step's time so far. */
  ms(): Record<string, number>;
}

export function stepTimes(start: number): StepTimes {
  const ms: Record<string, number> = {};
  const done = (step: string) => {
    ms[step] = Date.now() - start;
  };
  return {
    done,
    answered: (step, asked) => asked.finally(() => done(step)),
    ms: () => ({ ...ms }),
  };
}
