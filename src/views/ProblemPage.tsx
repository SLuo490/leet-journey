/**
 * Problem page (SPEC §7.4): metadata, prominent "Open on LeetCode", status
 * controls (start / solve + quality / stuck / park), notes, review state.
 * The app is a map and a memory — not a solution manual (SPEC §2).
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { SolveQuality } from '../types'
import { reviewDueAt, suggestParking } from '../lib/review'
import { todayISO } from '../lib/dates'
import { useApp } from '../state/AppDataContext'

const QUALITIES: SolveQuality[] = ['clean', 'hints', 'solution']

export default function ProblemPage() {
  const { id } = useParams()
  const problemId = Number(id)
  const { data, content, start, solve, markStuck, park, unpark, setNotes } = useApp()

  const problem = content.problems.find((p) => p.id === problemId)
  const record = data!.progress[problemId]

  const [notes, setNotesDraft] = useState(record?.notes ?? '')
  useEffect(() => setNotesDraft(record?.notes ?? ''), [record?.notes])

  const [saved, setSaved] = useState(false)
  const savedTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(savedTimer.current), [])

  if (!problem) return <p className="muted">Unknown problem — it may have been removed in a content refresh.</p>

  const today = todayISO()
  const reviewDue = record !== undefined && !record.graduatedAt && reviewDueAt(record) !== null && reviewDueAt(record)! <= today
  const parkSuggested = record !== undefined && suggestParking(record, today)

  const saveNotes = () => {
    setNotes(problemId, notes)
    setSaved(true)
    window.clearTimeout(savedTimer.current)
    savedTimer.current = window.setTimeout(() => setSaved(false), 1800)
  }

  return (
    <div className="problem-page">
      <Link to="/" className="back-link">
        Back to journey
      </Link>

      <h1>{problem.title}</h1>
      <p className="problem-meta">
        <span className={`chip chip--${problem.difficulty.toLowerCase()}`}>
          <i className="dot" />
          {problem.difficulty}
        </span>
        {problem.topics.map((topicId) => (
          <Link key={topicId} className="chip" to={`/topic/${topicId}`}>
            {content.topics.find((t) => t.id === topicId)?.name ?? topicId}
          </Link>
        ))}
        <span className="chip">
          <i className="dot" />
          LeetCode {problem.id}
        </span>
        {record && record.state !== 'not_started' && record.state !== 'solved' && (
          <span className={`chip chip--${record.parked ? 'parked' : record.state}`}>
            <i className="dot" />
            {record.parked ? 'parked' : record.state === 'in_progress' ? 'in progress' : record.state}
          </span>
        )}
      </p>

      <a className="leetcode-btn" href={problem.url} target="_blank" rel="noreferrer">
        Open on LeetCode
      </a>

      <section className="controls" aria-label="Status">
        {(!record || record.state === 'not_started') && (
          <button className="primary" onClick={() => start(problemId)}>
            Start
          </button>
        )}
        {record?.state === 'in_progress' && (
          <>
            {QUALITIES.map((quality) => (
              <button key={quality} onClick={() => solve(problemId, quality)}>
                Solved ({quality})
              </button>
            ))}
            <button onClick={() => markStuck(problemId)}>Stuck</button>
          </>
        )}
        {record?.state === 'stuck' && !record.parked && (
          <>
            {QUALITIES.map((quality) => (
              <button key={quality} onClick={() => solve(problemId, quality)}>
                Solved ({quality})
              </button>
            ))}
            <button onClick={() => park(problemId)}>Park</button>
          </>
        )}
        {record?.parked && (
          <button className="primary" onClick={() => unpark(problemId)}>
            Unpark
          </button>
        )}
        {record?.state === 'solved' && (
          <p className="solved-line">
            <span className={`chip chip--${record.solveQuality ?? 'clean'}`}>
              <i className="dot" />
              solved {record.solveQuality === 'clean' ? 'clean' : record.solveQuality === 'hints' ? 'with hints' : 'via solution'}
            </span>
            <span className="muted">
              review {Math.min(record.reviewCount, 9)}/
              {record.graduatedAt ? 'done' : reviewDue ? 'due today' : 'not due yet'}
            </span>
            {record.graduatedAt && <span className="chip chip--graduated"><i className="dot" />graduated</span>}
          </p>
        )}
      </section>

      {parkSuggested && (
        <p className="warning-strip">
          Stuck for a while — consider parking it. It will resurface in about 28 days or when the frontier
          returns to this topic.
        </p>
      )}

      <section className="notes">
        <label htmlFor="problem-notes">Notes</label>
        <textarea
          id="problem-notes"
          rows={5}
          value={notes}
          onChange={(e) => setNotesDraft(e.target.value)}
          placeholder="What did you learn? This is yours — export it."
        />
        <div className="save-row">
          <button className="primary" onClick={saveNotes}>
            Save notes
          </button>
          {saved && <span className="saved-flash" role="status">Saved.</span>}
        </div>
      </section>
    </div>
  )
}
