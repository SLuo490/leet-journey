/**
 * Core data shapes (SPEC §4). Everything in `src/lib` operates on these plain
 * data types — no browser, no React.
 */

export type Difficulty = "Easy" | "Medium" | "Hard";
export type SolveQuality = "clean" | "hints" | "solution";
export type ProblemState = "not_started" | "in_progress" | "solved" | "stuck";

export interface Topic {
  id: string; // slug, e.g. 'sliding-window'
  name: string;
  pedagogicalOrder: number; // fixed sequence position
  prerequisites: string[]; // topic ids that should come first (mostly empty)
  description: string;
}

/** Hydrated by the import script; read-only input to the app (SPEC §3). */
export interface Problem {
  id: number; // LeetCode numeric id — the stable key
  slug: string; // for the LeetCode URL
  title: string;
  difficulty: Difficulty;
  topics: string[]; // mapped from LeetCode tags → our taxonomy (canonical order)
  primaryTopic: string; // ordering topic (SPEC §5.4) — the roadmap's single home
  url: string;
  hints: string[]; // reserved — empty in v1
  solution: null; // reserved — null in v1
}

/** The generated, read-only content document (src/data/content.json). */
export interface ContentDoc {
  version: string; // stamp from the import script — refresh awareness (SPEC §4)
  topics: Topic[];
  problems: Problem[];
}

export interface PlanInputs {
  hoursPerWeek: number;
  deadline?: string; // ISO date, optional
  level: 0 | 1 | 2 | 3; // self-assessment tier (SPEC §6.2)
  weakAreas: string[]; // topic ids
}

export interface Plan {
  id: string;
  createdAt: string; // ISO date
  inputs: PlanInputs;
  order: number[]; // problem ids, canonical sequence
  weeklyTargets: number[]; // cumulative solved-count checkpoints per week
  projectedCompletion: string; // ISO date
}

export interface ProgressRecord {
  problemId: number;
  state: ProblemState;
  parked: boolean;
  solveQuality?: SolveQuality; // set when state becomes 'solved'
  reviewCount: number; // times resurfaced & re-attempted
  lastTouchedAt: string; // ISO date
  stuckSince?: string; // set when state becomes 'stuck'
  parkedAt?: string;
  graduatedAt?: string; // terminal review state (SPEC §8)
  notes: string; // user's local notes — the irreplaceable data
}

export interface AppData {
  contentVersion: string; // stamp from content.json, for refresh awareness
  plan: Plan | null; // null until onboarding completes
  progress: Record<number, ProgressRecord>;
  settings: { dailyReviewCap: number }; // default 5
}

/** One item in the computed review queue (SPEC §8). */
export interface ReviewItem {
  problemId: number;
  kind: "review" | "stuck" | "parked" | "resume";
  dueAt: string; // ISO date the item became due
}
