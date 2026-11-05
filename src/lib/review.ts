/**
 * The review system (SPEC §8): a pure function of `AppData` + today's date.
 * The queue is **computed, never stored** (SPEC §3 principle 4), so it cannot
 * drift out of sync with progress records.
 */
import type { AppData, ContentDoc, Problem, ProgressRecord, ReviewItem, SolveQuality } from '../types'
import { LADDER_ADVANCE, PARKED_RESURFACE_DAYS, PARK_SUGGEST_STUCK_DAYS, REVIEW_LADDERS, STUCK_RESURFACE_DAYS } from './constants'
import { addDays, daysBetween, todayISO } from './dates'
import { nextUpId } from './plan'

/** When a solved problem resurfaces: its quality's ladder rung, indexed by completed reviews. */
export function reviewDueAt(record: ProgressRecord): string | null {
  if (record.state !== 'solved' || !record.solveQuality) return null
  if (record.graduatedAt) return null // terminal — consolidated problems stop resurfacing
  const ladder = REVIEW_LADDERS[record.solveQuality]
  if (record.reviewCount >= ladder.length) return null // defensive: effectively graduated
  return addDays(record.lastTouchedAt, ladder[record.reviewCount])
}

/** Stuck problems resurface every ~3 days until solved or parked (SPEC §8). */
export function stuckDueAt(record: ProgressRecord): string | null {
  if (record.state !== 'stuck' || record.parked) return null
  return addDays(record.lastTouchedAt, STUCK_RESURFACE_DAYS)
}

/**
 * Parked problems resurface after ~28 days, or at the next milestone: the
 * frontier ("next up") entering the parked problem's topic block (SPEC §8).
 */
export function parkedDueAt(record: ProgressRecord, problem: Problem, frontierTopicId: string | null): string | null {
  if (!record.parked) return null
  const base = record.parkedAt ?? record.lastTouchedAt
  if (frontierTopicId !== null && problem.primaryTopic === frontierTopicId) return base // milestone: the frontier is back in this block
  return addDays(base, PARKED_RESURFACE_DAYS)
}

/** The app suggests parking after 14 stuck-days without progress (SPEC §8); the user decides. */
export function suggestParking(record: ProgressRecord, now = todayISO()): boolean {
  return record.state === 'stuck' && !record.parked && record.stuckSince !== undefined && daysBetween(record.stuckSince, now) >= PARK_SUGGEST_STUCK_DAYS
}

/**
 * Apply the outcome of a review attempt (SPEC §8):
 * - re-solved: advance the ladder by the quality's step; a clean re-solve
 *   accelerates (SPEC §8); reaching past the last rung graduates (terminal).
 * - failed: drop back to `stuck`; the ladder resets.
 */
export function completeReview(
  record: ProgressRecord,
  outcome: { result: 'solved'; quality: SolveQuality } | { result: 'failed' },
  now = todayISO(),
): ProgressRecord {
  if (outcome.result === 'failed') {
    return { ...record, state: 'stuck', stuckSince: now, lastTouchedAt: now, reviewCount: 0 }
  }
  const ladder = REVIEW_LADDERS[outcome.quality]
  const reviewCount = Math.min(record.reviewCount + LADDER_ADVANCE[outcome.quality], ladder.length)
  const graduated = reviewCount >= ladder.length
  return {
    ...record,
    state: 'solved',
    solveQuality: outcome.quality,
    reviewCount,
    lastTouchedAt: now,
    stuckSince: undefined,
    graduatedAt: graduated ? now : record.graduatedAt ?? undefined,
  }
}

/**
 * Today's queue: review items due today (capped by priority) + "resume" items
 * for in-progress problems. Resume is continuation of the user's own work, so
 * it does not count against the daily review cap (SPEC §8).
 *
 * Priority when over cap: stuck > due-for-review (oldest first) > parked resurfaces.
 */
export function computeReviewQueue(data: AppData, content: ContentDoc, options: { now?: string; cap?: number } = {}): ReviewItem[] {
  const now = options.now ?? todayISO()
  const cap = options.cap ?? data.settings.dailyReviewCap

  const frontierId = data.plan ? nextUpId(data.plan, content, data.progress) : null
  const frontierTopicId = frontierId === null ? null : content.problems.find((p) => p.id === frontierId)?.primaryTopic ?? null

  const byId = new Map(content.problems.map((p) => [p.id, p]))
  // "resume" never lands in `due` (it bypasses the cap, SPEC §8) — narrow the
  // kind so the priority table below stays total.
  type CappedItem = Omit<ReviewItem, 'kind'> & { kind: 'review' | 'stuck' | 'parked' }
  const due: CappedItem[] = []
  const resume: ReviewItem[] = []

  for (const record of Object.values(data.progress)) {
    const problem = byId.get(record.problemId)
    if (!problem) continue // orphan from a content refresh — hidden, unschedulable (SPEC §9)

    if (record.state === 'in_progress') {
      resume.push({ problemId: record.problemId, kind: 'resume', dueAt: record.lastTouchedAt })
      continue
    }
    if (record.state === 'solved') {
      const dueAt = reviewDueAt(record)
      if (dueAt !== null && dueAt <= now) due.push({ problemId: record.problemId, kind: 'review', dueAt })
      continue
    }
    if (record.state === 'stuck') {
      const dueAt = stuckDueAt(record)
      if (dueAt !== null && dueAt <= now) due.push({ problemId: record.problemId, kind: 'stuck', dueAt })
      continue
    }
    if (record.parked) {
      const dueAt = parkedDueAt(record, problem, frontierTopicId)
      if (dueAt !== null && dueAt <= now) due.push({ problemId: record.problemId, kind: 'parked', dueAt })
    }
  }

  const priority = { stuck: 0, review: 1, parked: 2 } as const
  const capped = [...due].sort((a, b) => priority[a.kind] - priority[b.kind] || a.dueAt.localeCompare(b.dueAt)).slice(0, Math.max(0, cap))

  return [...resume, ...capped].sort((a, b) => a.dueAt.localeCompare(b.dueAt))
}
