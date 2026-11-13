/**
 * Pure helpers over an existing Plan + progress (SPEC §4 principle 4:
 * "next up" is computed, never stored — no cursor).
 */
import type { ContentDoc, Plan, ProgressRecord } from "../types";
import { MINUTES_PER_DIFFICULTY } from "./constants";
import { addDays, daysBetween, todayISO } from "./dates";

/** A problem is "done" for frontier purposes once solved (graduated included). */
export function isDone(record: ProgressRecord | undefined): boolean {
  return record?.state === "solved";
}

/**
 * "Next up" = the first problem in `plan.order` that is not solved and not
 * parked. (SPEC §4 says "not solved/graduated"; parked problems are deliberately
 * set aside — SPEC §8 — so they cannot be the frontier either.)
 */
export function nextUpId(
  plan: Plan,
  _content: ContentDoc,
  progress: Record<number, ProgressRecord>,
): number | null {
  for (const id of plan.order) {
    const record = progress[id];
    if (!isDone(record) && !record?.parked) return id;
  }
  return null; // journey complete (SPEC §9 terminal state)
}

export type TopicStatus = "untouched" | "in-flight" | "complete";

/**
 * Visual state of a topic on the route map. Unlike `TopicStatus` (plan-scoped,
 * SPEC §5.4), the route reflects *all* curated problems of a topic plus the
 * user's history, so the map stays stable across re-pacing: the road shows
 * where you have actually been, while the plan paces only the remainder.
 */
export type RouteNodeState = "complete" | "in-flight" | "untouched" | "empty";

export interface RouteNode {
  topicId: string;
  name: string;
  state: RouteNodeState;
  solved: number;
  total: number; // curated problems in this topic (0 = not yet curated)
}

/** One node per topic, in canonical pedagogical order (SPEC §5.3). */
export function routeNodes(
  content: ContentDoc,
  progress: Record<number, ProgressRecord>,
): RouteNode[] {
  return content.topics
    .slice()
    .sort((a, b) => a.pedagogicalOrder - b.pedagogicalOrder)
    .map((topic) => {
      const problems = content.problems.filter(
        (p) => p.primaryTopic === topic.id,
      );
      const solved = problems.filter((p) => isDone(progress[p.id])).length;
      const touched = problems.some((p) => {
        const record = progress[p.id];
        return record !== undefined && record.state !== "not_started";
      });
      const state: RouteNodeState =
        problems.length === 0
          ? "empty"
          : solved === problems.length
            ? "complete"
            : touched
              ? "in-flight"
              : "untouched";
      return {
        topicId: topic.id,
        name: topic.name,
        state,
        solved,
        total: problems.length,
      };
    });
}

export interface TopicProgress {
  topicId: string;
  total: number; // problems of this topic in the plan
  solved: number;
  state: TopicStatus;
}

/**
 * Per-topic status for the topic map (SPEC §7.2). Each problem appears under
 * exactly one topic (§5.4), so "topic complete" is unambiguous. Only problems
 * in the current plan count — a re-paced remainder re-baselines the map.
 */
export function topicProgress(
  plan: Plan,
  content: ContentDoc,
  progress: Record<number, ProgressRecord>,
): TopicProgress[] {
  const byId = new Map(content.problems.map((p) => [p.id, p]));
  const acc = new Map<
    string,
    { total: number; solved: number; touched: boolean }
  >();
  for (const id of plan.order) {
    const problem = byId.get(id);
    if (!problem) continue; // content refreshed away — orphan, not part of the map (SPEC §9)
    const entry = acc.get(problem.primaryTopic) ?? {
      total: 0,
      solved: 0,
      touched: false,
    };
    entry.total++;
    const record = progress[id];
    if (record?.state === "solved") entry.solved++;
    if (record && record.state !== "not_started") entry.touched = true;
    acc.set(problem.primaryTopic, entry);
  }
  return [...acc.entries()]
    .map(([topicId, { total, solved, touched }]) => ({
      topicId,
      total,
      solved,
      state: (solved === total
        ? "complete"
        : touched
          ? "in-flight"
          : "untouched") as TopicStatus,
    }))
    .sort((a, b) => {
      const order = (id: string) =>
        content.topics.find((t) => t.id === id)?.pedagogicalOrder ?? 999;
      return order(a.topicId) - order(b.topicId);
    });
}

/** Clean / hints / solution split of all solved problems (SPEC §7.2). */
export function qualitySplit(progress: Record<number, ProgressRecord>): {
  clean: number;
  hints: number;
  solution: number;
} {
  const split = { clean: 0, hints: 0, solution: 0 };
  for (const record of Object.values(progress)) {
    if (record.state === "solved" && record.solveQuality)
      split[record.solveQuality]++;
  }
  return split;
}

/**
 * Recompute the projected completion from actual pace (SPEC §8.4): minutes left
 * for every unsolved plan problem, at the plan's own hours/week. Parked and
 * stuck problems count — they still have to be solved eventually.
 */
export function recomputeProjection(
  plan: Plan,
  content: ContentDoc,
  progress: Record<number, ProgressRecord>,
  now = todayISO(),
): { projectedCompletion: string; remainingMinutes: number } {
  const byId = new Map(content.problems.map((p) => [p.id, p]));
  let remainingMinutes = 0;
  for (const id of plan.order) {
    if (isDone(progress[id])) continue;
    const problem = byId.get(id);
    if (!problem) continue; // orphan from a content refresh
    remainingMinutes += MINUTES_PER_DIFFICULTY[problem.difficulty];
  }
  const minutesPerWeek = plan.inputs.hoursPerWeek * 60;
  const weeks =
    minutesPerWeek > 0 ? Math.ceil(remainingMinutes / minutesPerWeek) : 0;
  return { projectedCompletion: addDays(now, weeks * 7), remainingMinutes };
}

/** True when the recomputed projection slips past the plan's by more than `threshold` of its horizon (SPEC §8.4). */
export function paceDrift(
  plan: Plan,
  content: ContentDoc,
  progress: Record<number, ProgressRecord>,
  threshold = 0.2,
  now = todayISO(),
): boolean {
  const horizonDays = Math.max(
    1,
    daysBetween(plan.createdAt, plan.projectedCompletion),
  );
  const slipDays = daysBetween(
    plan.projectedCompletion,
    recomputeProjection(plan, content, progress, now).projectedCompletion,
  );
  return slipDays / horizonDays > threshold;
}
