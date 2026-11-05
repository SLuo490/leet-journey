/**
 * The tunable constants tables (SPEC §6.2, §8). Everything "smart" reads its
 * magic numbers from here so pacing and review behavior are reviewed in one
 * place, not scattered through logic.
 */
import type { Difficulty, SolveQuality } from "../types";

/** Minutes per problem by difficulty, inclusive of review (SPEC §6.2). */
export const MINUTES_PER_DIFFICULTY: Record<Difficulty, number> = {
  Easy: 40,
  Medium: 75,
  Hard: 120,
};

/**
 * Starting offset into the canonical sequence per level tier (SPEC §6.2):
 * higher tiers skip ahead of warmups already mastered. Sized for the full
 * ~600–900 problem library; revisit when curation lands (SPEC §5.1).
 */
export const LEVEL_OFFSETS: Record<0 | 1 | 2 | 3, number> = {
  0: 0, // true beginner
  1: 40, // solves Easies
  2: 150, // some Mediums
  3: 350, // comfortable with Mediums
};

/** Spaced-review interval ladders in days, by solve quality (SPEC §8). */
export const REVIEW_LADDERS: Record<SolveQuality, number[]> = {
  clean: [1, 3, 7, 14],
  hints: [1, 2, 5, 10, 21],
  solution: [1, 1, 3, 7, 14, 30],
};

/**
 * Rungs advanced per completed review, by the quality of the re-solve.
 * A clean re-solve accelerates the ladder (SPEC §8); leaning on hints or the
 * solution again advances more slowly. Failing a review drops to `stuck`.
 */
export const LADDER_ADVANCE: Record<SolveQuality, number> = {
  clean: 2,
  hints: 1,
  solution: 1,
};

/** Stuck problems resurface every N days until solved or parked (SPEC §8). */
export const STUCK_RESURFACE_DAYS = 3;

/** Parking is suggested after N stuck-days without progress (SPEC §8). */
export const PARK_SUGGEST_STUCK_DAYS = 14;

/** Parked problems resurface after N days (or at the next milestone) (SPEC §8). */
export const PARKED_RESURFACE_DAYS = 28;

/** Default daily review cap — the guardrail against review overload (SPEC §8). */
export const DEFAULT_DAILY_REVIEW_CAP = 5;

/** Pace drift: re-pace is suggested when projection slips more than this (SPEC §8.4). */
export const DRIFT_THRESHOLD = 0.2;

/** Valid range for the intake's hours/week (SPEC §1: ~2–10 h/week part-timers). */
export const HOURS_PER_WEEK_MIN = 1;
export const HOURS_PER_WEEK_MAX = 40;
