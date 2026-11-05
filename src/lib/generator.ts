/**
 * The plan generator (SPEC §6): a pure function from intake to Plan.
 *
 *   1. validate inputs
 *   2. level tier → starting offset into the canonical sequence
 *   3. topics in pedagogical order; within a topic, Easy → Medium → Hard
 *      (stable: difficulty rank, then LeetCode id); weak-area topics are
 *      promoted earlier — but never before their declared prerequisites
 *   4. pacing: minutes-per-problem by difficulty → weeklyTargets[] + projectedCompletion
 *   5. feasibility check: an infeasible deadline warns with the real number
 */
import type { ContentDoc, Difficulty, Plan, PlanInputs } from '../types'
import { HOURS_PER_WEEK_MAX, HOURS_PER_WEEK_MIN, LEVEL_OFFSETS, MINUTES_PER_DIFFICULTY } from './constants'
import { addDays, daysBetween, todayISO } from './dates'

const DIFFICULTY_RANK: Record<Difficulty, number> = { Easy: 0, Medium: 1, Hard: 2 }

export interface FeasibilityWarning {
  kind: 'deadline-infeasible'
  deadline: string
  projectedCompletion: string // what the given pace actually yields
  requiredHoursPerWeek: number // the real hours/week that would meet the deadline
}

export interface GenerateOptions {
  /**
   * Re-pace mode (SPEC §6.3): recompute order/pacing over UNSOLVED problems
   * with fresh inputs. Solved/graduated problems drop out of the sequence;
   * all ProgressRecords are preserved and re-joined by ID. The level offset
   * does not apply (warmups were already consumed on the original run).
   */
  repace?: boolean
  /** Existing progress records — only consulted in re-pace mode. */
  progress?: Record<number, { state: string }>
  /** Injectable clock (ISO date) for deterministic tests. */
  now?: string
}

export interface GenerateResult {
  plan: Plan
  warnings: FeasibilityWarning[]
}

export function validateInputs(inputs: PlanInputs, content: ContentDoc): void {
  if (!Number.isFinite(inputs.hoursPerWeek) || inputs.hoursPerWeek < HOURS_PER_WEEK_MIN || inputs.hoursPerWeek > HOURS_PER_WEEK_MAX) {
    throw new Error(`hoursPerWeek must be between ${HOURS_PER_WEEK_MIN} and ${HOURS_PER_WEEK_MAX}`)
  }
  if (![0, 1, 2, 3].includes(inputs.level)) {
    throw new Error(`level must be 0..3, got ${inputs.level}`)
  }
  const topicIds = new Set(content.topics.map((t) => t.id))
  for (const topicId of inputs.weakAreas) {
    if (!topicIds.has(topicId)) throw new Error(`weak area "${topicId}" is not a known topic`)
  }
  if (inputs.deadline) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inputs.deadline)) throw new Error(`deadline must be an ISO date (YYYY-MM-DD)`)
    if (daysBetween(todayISO(), inputs.deadline) < 0) throw new Error('deadline is in the past')
  }
}

/** Topics in canonical (pedagogical) order. */
function canonicalTopics(content: ContentDoc) {
  return [...content.topics].sort((a, b) => a.pedagogicalOrder - b.pedagogicalOrder)
}

/** A topic's problems in ramp order: Easy → Medium → Hard, then LeetCode id (stable). */
function rampedProblems(content: ContentDoc, topicId: string): number[] {
  return content.problems
    .filter((p) => p.primaryTopic === topicId)
    .sort((a, b) => DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty] || a.id - b.id)
    .map((p) => p.id)
}

/**
 * The full canonical sequence: topics in pedagogical order, each ramped.
 * This is what the level offset slices into (SPEC §6.2).
 */
export function canonicalOrder(content: ContentDoc): number[] {
  return canonicalTopics(content).flatMap((t) => rampedProblems(content, t.id))
}

/**
 * Weak-area promotion (SPEC §6.2): greedy over canonical order — at each step,
 * place the earliest topic whose prerequisites are all placed, preferring weak
 * areas. Non-weak topics keep their relative order; a weak area jumps ahead of
 * everything that does not gate it, but never before its declared prerequisites.
 */
export function promotedTopicOrder(content: ContentDoc, weakAreas: string[]): string[] {
  const topics = canonicalTopics(content)
  const prereqs = new Map(topics.map((t) => [t.id, t.prerequisites]))
  const present = new Set(topics.map((t) => t.id))
  const weak = new Set(weakAreas)
  const placed = new Set<string>()
  const order: string[] = []

  while (order.length < topics.length) {
    // A prerequisite absent from this topic set is already consumed/skipped — satisfied.
    const available = topics.filter((t) => !placed.has(t.id) && (prereqs.get(t.id) ?? []).every((p) => !present.has(p) || placed.has(p)))
    if (available.length === 0) {
      throw new Error('circular topic prerequisites — cannot order the roadmap')
    }
    const pick = available.find((t) => weak.has(t.id)) ?? available[0]
    order.push(pick.id)
    placed.add(pick.id)
  }
  return order
}

/**
 * Pacing simulation (SPEC §6.2): a continuous minutes-timeline at the user's
 * hours/week; each problem occupies its difficulty estimate and lands in the
 * week it *completes*. `weeklyTargets[w-1]` is the cumulative solved count at
 * the end of week w (flat entries are real plateaus — a long Hard straddling
 * weeks shows as an unchanged checkpoint).
 */
export function simulatePacing(
  order: number[],
  content: ContentDoc,
  hoursPerWeek: number,
  createdAt: string,
): { weeklyTargets: number[]; projectedCompletion: string } {
  const byId = new Map(content.problems.map((p) => [p.id, p]))
  const minutesPerWeek = hoursPerWeek * 60
  if (minutesPerWeek <= 0) return { weeklyTargets: [], projectedCompletion: createdAt }

  let clock = 0 // total minutes consumed
  const perWeek = new Map<number, number>()
  for (const id of order) {
    const problem = byId.get(id)
    if (!problem) continue // orphan from a content refresh
    clock += MINUTES_PER_DIFFICULTY[problem.difficulty]
    const week = Math.ceil(clock / minutesPerWeek)
    perWeek.set(week, (perWeek.get(week) ?? 0) + 1)
  }

  const maxWeek = perWeek.size > 0 ? Math.max(...perWeek.keys()) : 0
  const weeklyTargets: number[] = []
  let cumulative = 0
  for (let week = 1; week <= maxWeek; week++) {
    cumulative += perWeek.get(week) ?? 0
    weeklyTargets.push(cumulative)
  }
  return { weeklyTargets, projectedCompletion: addDays(createdAt, maxWeek * 7) }
}

/** Generate (or re-generate) a Plan from intake. Pure — inject `now` in tests. */
export function generatePlan(inputs: PlanInputs, content: ContentDoc, options: GenerateOptions = {}): GenerateResult {
  validateInputs(inputs, content)
  const now = options.now ?? todayISO()

  // 2+3. Canonical sequence, then the user's starting point.
  let order = canonicalOrder(content)

  if (options.repace && options.progress) {
    // Re-pace: only unsolved problems remain in the sequence (SPEC §6.3).
    order = order.filter((id) => options.progress?.[id]?.state !== 'solved')
  } else {
    // Fresh run: skip ahead of warmups already mastered (SPEC §6.2).
    const offset = LEVEL_OFFSETS[inputs.level] ?? 0
    if (offset > 0) order = order.slice(offset)
  }

  // Weak-area promotion over whatever topics remain.
  const remainingByTopic = new Map<string, number[]>()
  for (const id of order) {
    const problem = content.problems.find((p) => p.id === id)
    if (!problem) continue
    const list = remainingByTopic.get(problem.primaryTopic) ?? []
    list.push(id)
    remainingByTopic.set(problem.primaryTopic, list)
  }
  const topicIds = [...remainingByTopic.keys()]
  order = promotedTopicOrder(
    { ...content, topics: content.topics.filter((t) => topicIds.includes(t.id)) },
    inputs.weakAreas,
  ).flatMap((topicId) => remainingByTopic.get(topicId) ?? [])

  // 4. Pacing.
  const { weeklyTargets, projectedCompletion } = simulatePacing(order, content, inputs.hoursPerWeek, now)

  // 5. Feasibility: never a silent false promise (SPEC §6.2).
  const warnings: FeasibilityWarning[] = []
  if (inputs.deadline && projectedCompletion > inputs.deadline) {
    const weeksAvailable = daysBetween(now, inputs.deadline) / 7
    const totalMinutes = order.reduce((sum, id) => {
      const problem = content.problems.find((p) => p.id === id)
      return sum + (problem ? MINUTES_PER_DIFFICULTY[problem.difficulty] : 0)
    }, 0)
    const required = weeksAvailable > 0 ? totalMinutes / (weeksAvailable * 60) : Infinity
    warnings.push({ kind: 'deadline-infeasible', deadline: inputs.deadline, projectedCompletion, requiredHoursPerWeek: required })
  }

  const plan: Plan = {
    id: `plan-${now}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now,
    inputs: { ...inputs, weakAreas: [...new Set(inputs.weakAreas)] },
    order,
    weeklyTargets,
    projectedCompletion,
  }
  return { plan, warnings }
}
