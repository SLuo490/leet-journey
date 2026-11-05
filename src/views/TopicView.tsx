/**
 * Topic view (SPEC §7.3): problems in ramp order with status chips, grouped by
 * the difficulty band they open. Free navigation — the canonical order guides,
 * it does not gate.
 */
import { Link, useParams } from 'react-router-dom'
import type { Difficulty, ProgressRecord } from '../types'
import { useApp } from '../state/AppDataContext'

const DIFFICULTY_RANK: Record<Difficulty, number> = { Easy: 0, Medium: 1, Hard: 2 }

function statusChip(record: ProgressRecord | undefined) {
  if (!record || record.state === 'not_started') return null
  if (record.parked)
    return (
      <span className="chip chip--parked">
        <i className="dot" />
        parked
      </span>
    )
  if (record.state === 'solved') {
    return record.graduatedAt ? (
      <span className="chip chip--graduated">
        <i className="dot" />
        graduated
      </span>
    ) : (
      <span className="chip chip--solved">
        <i className="dot" />
        solved
      </span>
    )
  }
  return (
    <span className={`chip chip--${record.state}`}>
      <i className="dot" />
      {record.state}
    </span>
  )
}

export default function TopicView() {
  const { topicId } = useParams()
  const { data, content } = useApp()

  const topic = content.topics.find((t) => t.id === topicId)
  if (!topic) return <p className="muted">Unknown topic.</p>

  const problems = content.problems
    .filter((p) => p.primaryTopic === topic.id)
    .sort((a, b) => DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty] || a.id - b.id)

  const bandCounts = (['Easy', 'Medium', 'Hard'] as const)
    .map((d) => ({ difficulty: d, count: problems.filter((p) => p.difficulty === d).length }))
    .filter((b) => b.count > 0)

  // A band rule marks where each difficulty band begins (not above the first).
  const bandStarts = new Set<Difficulty>()

  return (
    <div className="topic">
      <header className="topic-head">
        <h1>{topic.name}</h1>
        <p className="muted">{topic.description}</p>
      </header>

      {problems.length === 0 ? (
        <p className="muted">No curated problems in this topic yet — the library grows via curation PRs.</p>
      ) : (
        <>
          <div className="ramp-summary">
            {bandCounts.map((band) => (
              <span key={band.difficulty} className={`chip chip--${band.difficulty.toLowerCase()}`}>
                <i className="dot" />
                {band.count} {band.difficulty.toLowerCase()}
              </span>
            ))}
          </div>

          {problems.map((problem, index) => {
            const bandStart = !bandStarts.has(problem.difficulty)
            bandStarts.add(problem.difficulty)
            return (
              <div key={problem.id}>
                {bandStart && index > 0 && (
                  <div className="band-rule">
                    <span>{problem.difficulty}</span>
                  </div>
                )}
                <Link className="problem-row" to={`/problem/${problem.id}`}>
                  <span className={`chip chip--${problem.difficulty.toLowerCase()}`}>
                    <i className="dot" />
                    {problem.difficulty}
                  </span>
                  <span className="problem-title">{problem.title}</span>
                  {statusChip(data!.progress[problem.id])}
                  <span className="problem-id">{problem.id}</span>
                </Link>
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}
