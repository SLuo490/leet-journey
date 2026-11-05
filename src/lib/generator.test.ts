import { describe, expect, it } from 'vitest'
import type { ContentDoc, Difficulty, PlanInputs, Problem, Topic } from '../types'
import { canonicalOrder, generatePlan, promotedTopicOrder, simulatePacing } from './generator'
import { LEVEL_OFFSETS } from './constants'

function topic(id: string, order: number, prerequisites: string[] = []): Topic {
  return { id, name: id.toUpperCase(), pedagogicalOrder: order, prerequisites, description: '' }
}

function problem(id: number, difficulty: Difficulty, primaryTopic: string): Problem {
  return { id, slug: `p${id}`, title: `P${id}`, difficulty, topics: [primaryTopic], primaryTopic, url: '', hints: [], solution: null }
}

const NOW = '2026-11-02'

function inputs(overrides: Partial<PlanInputs> = {}): PlanInputs {
  return { hoursPerWeek: 5, level: 0, weakAreas: [], ...overrides }
}

describe('canonicalOrder', () => {
  const content: ContentDoc = {
    version: 'test',
    topics: [topic('t1', 1), topic('t2', 2, ['t1']), topic('t3', 3)],
    problems: [
      problem(10, 'Easy', 't1'),
      problem(11, 'Medium', 't1'),
      problem(20, 'Easy', 't2'),
      problem(30, 'Hard', 't3'),
      problem(31, 'Easy', 't3'),
    ],
  }

  it('orders topics pedagogically and ramps Easy → Medium → Hard within each', () => {
    // t3's ramp puts the Easy (31) before the Hard (30) despite higher id.
    expect(canonicalOrder(content)).toEqual([10, 11, 20, 31, 30])
  })

  it('ties within a difficulty break by LeetCode id (stable)', () => {
    const two: ContentDoc = {
      version: 'test',
      topics: [topic('t1', 1)],
      problems: [problem(9, 'Easy', 't1'), problem(2, 'Easy', 't1'), problem(5, 'Easy', 't1')],
    }
    expect(canonicalOrder(two)).toEqual([2, 5, 9])
  })
})

describe('promotedTopicOrder (weak areas)', () => {
  const content: ContentDoc = {
    version: 'test',
    topics: [topic('t1', 1), topic('t2', 2, ['t1']), topic('t3', 3)],
    problems: [problem(1, 'Easy', 't1'), problem(2, 'Easy', 't2'), problem(3, 'Easy', 't3')],
  }

  it('promotes a weak area ahead of non-weak topics', () => {
    expect(promotedTopicOrder(content, ['t3'])).toEqual(['t3', 't1', 't2'])
  })

  it('never places a weak area before its declared prerequisites', () => {
    // t2 requires t1, so it can only jump ahead of t3.
    expect(promotedTopicOrder(content, ['t2'])).toEqual(['t1', 't2', 't3'])
  })

  it('keeps non-weak topics in their relative order', () => {
    expect(promotedTopicOrder(content, [])).toEqual(['t1', 't2', 't3'])
  })

  it('throws on circular prerequisites', () => {
    const cyclic: ContentDoc = { version: 'test', topics: [topic('a', 1, ['b']), topic('b', 2, ['a'])], problems: [] }
    expect(() => promotedTopicOrder(cyclic, [])).toThrow(/circular/)
  })
})

describe('generatePlan', () => {
  const content: ContentDoc = {
    version: 'test',
    topics: [topic('t1', 1), topic('t2', 2)],
    problems: [problem(1, 'Easy', 't1'), problem(2, 'Medium', 't1'), problem(3, 'Hard', 't2')],
  }

  it('emits a plan with the full canonical order at tier 0', () => {
    const { plan, warnings } = generatePlan(inputs(), content, { now: NOW })
    expect(plan.order).toEqual([1, 2, 3])
    expect(warnings).toEqual([])
    expect(plan.createdAt).toBe(NOW)
  })

  it('applies the level offset for fresh runs (warmups already mastered)', () => {
    const big: ContentDoc = {
      version: 'test',
      topics: [topic('t1', 1), topic('t2', 2)],
      problems: Array.from({ length: LEVEL_OFFSETS[1] + 3 }, (_, i) => problem(100 + i, 'Easy' as Difficulty, i < LEVEL_OFFSETS[1] ? 't1' : 't2')),
    }
    const { plan } = generatePlan(inputs({ level: 1 }), big, { now: NOW })
    expect(plan.order).toEqual([100 + LEVEL_OFFSETS[1], 101 + LEVEL_OFFSETS[1], 102 + LEVEL_OFFSETS[1]])
  })

  it('computes pacing: weekly checkpoints and projected completion', () => {
    // Easy 40 + Medium 75 + Hard 120 = 235 min at 1 h/week (60 min) → weeks: E→w1, M→w2, H→w4.
    const { plan } = generatePlan(inputs({ hoursPerWeek: 1, level: 0 }), content, { now: NOW })
    expect(plan.weeklyTargets).toEqual([1, 2, 2, 3])
    expect(plan.projectedCompletion).toBe('2026-12-14') // NOW + 4 weeks
  })

  it('warns (with the real number) when a deadline is infeasible', () => {
    const { plan, warnings } = generatePlan(inputs({ hoursPerWeek: 1, deadline: '2026-11-30' }), content, { now: NOW })
    expect(warnings).toHaveLength(1)
    const w = warnings[0]!
    expect(w.kind).toBe('deadline-infeasible')
    // 235 min of work in 4 weeks = 5.9 h/week needed.
    expect(w.requiredHoursPerWeek).toBeCloseTo(235 / (4 * 60), 1)
    expect(plan.projectedCompletion).toBe('2026-12-14')
  })

  it('does not warn when the deadline is met', () => {
    const { warnings } = generatePlan(inputs({ hoursPerWeek: 10, deadline: '2027-01-01' }), content, { now: NOW })
    expect(warnings).toEqual([])
  })

  it('rejects invalid inputs', () => {
    expect(() => generatePlan(inputs({ hoursPerWeek: 0 }), content, { now: NOW })).toThrow(/hoursPerWeek/)
    expect(() => generatePlan(inputs({ level: 7 as 0 | 1 | 2 | 3 }), content, { now: NOW })).toThrow(/level/)
    expect(() => generatePlan(inputs({ weakAreas: ['nope'] }), content, { now: NOW })).toThrow(/weak area/)
    expect(() => generatePlan(inputs({ deadline: '2020-01-01' }), content, { now: NOW })).toThrow(/past/)
  })

  it('re-pace: recomputes over unsolved problems only, preserving records by ID', () => {
    const progress = { 1: { state: 'solved' } as never, 2: { state: 'stuck' } as never }
    const { plan } = generatePlan(inputs({ hoursPerWeek: 5, level: 3 }), content, { repace: true, progress, now: NOW })
    // Solved problem 1 drops out; the level offset does NOT re-apply on re-pace.
    expect(plan.order).toEqual([2, 3])
  })

  it('re-pace: a fully solved remainder yields an empty plan', () => {
    const progress = { 1: { state: 'solved' } as never, 2: { state: 'solved' } as never, 3: { state: 'solved' } as never }
    const { plan } = generatePlan(inputs(), content, { repace: true, progress, now: NOW })
    expect(plan.order).toEqual([])
    expect(plan.weeklyTargets).toEqual([])
    expect(plan.projectedCompletion).toBe(NOW)
  })
})

describe('simulatePacing', () => {
  const content: ContentDoc = {
    version: 'test',
    topics: [topic('t1', 1)],
    problems: [problem(1, 'Easy', 't1'), problem(2, 'Hard', 't1')],
  }

  it('a single problem longer than a week still completes (in the week it finishes)', () => {
    // Hard = 120 min at 1 h/week → completes in week 2.
    const { weeklyTargets, projectedCompletion } = simulatePacing([1, 2], content, 1, NOW)
    expect(weeklyTargets).toEqual([1, 2]) // E in w1; H finishes in w2
    expect(projectedCompletion).toBe('2026-11-16') // NOW + 2 weeks
  })

  it('empty order completes immediately', () => {
    const { weeklyTargets, projectedCompletion } = simulatePacing([], content, 5, NOW)
    expect(weeklyTargets).toEqual([])
    expect(projectedCompletion).toBe(NOW)
  })
})
