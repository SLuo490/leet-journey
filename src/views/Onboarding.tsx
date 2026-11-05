/**
 * First-run onboarding (SPEC §7.1): intake form → live plan preview → confirm.
 * The preview shows the road ahead — the full trail in your personalized
 * (promoted) order — and updates as you answer.
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { PlanInputs } from '../types'
import { generatePlan, promotedTopicOrder } from '../lib/generator'
import { routeNodes } from '../lib/plan'
import { useApp } from '../state/AppDataContext'
import RouteMap from '../components/RouteMap'

const LEVEL_LABELS = ['True beginner', 'Solves Easies', 'Some Mediums', 'Comfortable with Mediums'] as const

function formatMonth(iso: string): string {
  const date = new Date(`${iso}T00:00:00`)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString('en', { month: 'long', year: 'numeric' })
}

export default function Onboarding() {
  const { content, completeOnboarding } = useApp()
  const navigate = useNavigate()

  const [hoursPerWeek, setHoursPerWeek] = useState(5)
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(0)
  const [weakAreas, setWeakAreas] = useState<string[]>([])
  const [deadline, setDeadline] = useState('')

  const preview = useMemo(() => {
    try {
      const inputs: PlanInputs = { hoursPerWeek, level, weakAreas, deadline: deadline || undefined }
      return generatePlan(inputs, content)
    } catch {
      return null // invalid inputs (e.g. hours out of range) — preview hidden until valid
    }
  }, [hoursPerWeek, level, weakAreas, deadline, content])

  const warnings = preview?.warnings ?? []
  const topicOrder = preview ? promotedTopicOrder(content, preview.plan.inputs.weakAreas) : []
  const weekOne = preview ? preview.plan.weeklyTargets[0] ?? preview.plan.order.length : 0

  const confirm = () => {
    if (!preview) return
    completeOnboarding({ hoursPerWeek, level, weakAreas, deadline: deadline || undefined })
    navigate('/')
  }

  // The road ahead, in the user's personalized (promoted) order. No progress
  // exists yet on first run, so states come from the curated library alone.
  const baseNodes = useMemo(() => routeNodes(content, {}), [content])
  const nodeById = new Map(baseNodes.map((n) => [n.topicId, n]))
  const previewNodes = topicOrder
    .map((id) => nodeById.get(id))
    .filter((n): n is NonNullable<typeof n> => n !== undefined)

  return (
    <div className="onboard">
      <header>
        <h1>Plan your journey</h1>
        <p className="muted">
          A full-mastery roadmap — every major topic, Easy to Hard, paced to your life. Tell me a little
          about yourself and I'll lay out the road.
        </p>
      </header>

      <div className="onboard-grid">
        <form
          className="onboard-form"
          onSubmit={(e) => {
            e.preventDefault()
            confirm()
          }}
        >
          <label>
            Hours per week
            <input type="number" min={1} max={40} value={hoursPerWeek} onChange={(e) => setHoursPerWeek(Number(e.target.value))} />
          </label>

          <fieldset>
            <legend>Where are you now?</legend>
            {LEVEL_LABELS.map((label, tier) => (
              <label key={tier} className="radio-row">
                <input type="radio" name="level" checked={level === tier} onChange={() => setLevel(tier as 0 | 1 | 2 | 3)} />
                <span className="radio-dot" />
                <span className="radio-text">{label}</span>
              </label>
            ))}
          </fieldset>

          <fieldset>
            <legend>
              Weak areas <span className="hint">— optional, these get promoted earlier</span>
            </legend>
            <div className="chip-grid">
              {content.topics.map((topic) => (
                <label key={topic.id} className={`chip chip--toggle${weakAreas.includes(topic.id) ? ' active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={weakAreas.includes(topic.id)}
                    onChange={(e) => setWeakAreas((current) => (e.target.checked ? [...current, topic.id] : current.filter((id) => id !== topic.id)))}
                  />
                  {topic.name}
                </label>
              ))}
            </div>
          </fieldset>

          <label>
            Deadline <span className="hint">— optional</span>
            <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </label>

          <button type="submit" className="primary btn-lg" disabled={!preview}>
            Start the journey
          </button>
        </form>

        <aside className="panel onboard-preview" aria-label="Plan preview">
          <div className="panel-head">
            <h2>Your plan</h2>
          </div>

          {preview ? (
            <>
              {warnings.map((w) => (
                <p key={w.kind} className="warning">
                  At {hoursPerWeek} h/week you finish {formatMonth(w.projectedCompletion)}, past your deadline of{' '}
                  {w.deadline}. You'd need about{' '}
                  {Number.isFinite(w.requiredHoursPerWeek) ? `${w.requiredHoursPerWeek.toFixed(1)} h/week` : 'more time'} to make it.
                </p>
              ))}
              <RouteMap nodes={previewNodes} compact />
              <ul className="preview-facts">
                <li>
                  <strong>{preview.plan.order.length}</strong> problems across {topicOrder.length} topics
                </li>
                <li>
                  Week 1: about <strong>{weekOne}</strong> problems
                </li>
                <li>
                  Finish around <strong className="mono">{formatMonth(preview.plan.projectedCompletion)}</strong>
                </li>
              </ul>
            </>
          ) : (
            <p className="muted">Set your hours per week to see the road ahead.</p>
          )}
        </aside>
      </div>
    </div>
  )
}
