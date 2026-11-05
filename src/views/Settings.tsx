/**
 * Settings (SPEC §7.5): export/import JSON, orphan cleanup, re-pace,
 * content version display, daily review cap.
 */
import { useRef, useState } from 'react'
import type { PlanInputs } from '../types'
import { exportJson, importConflictSummary, importJson } from '../lib/storage'
import { todayISO } from '../lib/dates'
import { useApp } from '../state/AppDataContext'

const LEVEL_LABELS = ['True beginner', 'Solves Easies', 'Some Mediums', 'Comfortable with Mediums'] as const

export default function Settings() {
  const { data, content, repace, setDailyReviewCap, importData, cleanOrphans } = useApp()

  const [cap, setCap] = useState(data!.settings.dailyReviewCap)
  const [message, setMessage] = useState('')
  const [hoursPerWeek, setHoursPerWeek] = useState(data!.plan?.inputs.hoursPerWeek ?? 5)
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(data!.plan?.inputs.level ?? 0)
  const [weakAreas] = useState<string[]>(data!.plan?.inputs.weakAreas ?? [])
  const fileRef = useRef<HTMLInputElement>(null)

  const orphans = Object.entries(data!.progress).filter(([id]) => !content.problems.some((p) => p.id === Number(id)))

  const doExport = () => {
    const blob = new Blob([exportJson(data!)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `leet-journey-${todayISO()}.json`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const onImportFile = (file: File) => {
    void file.text().then((text) => {
      try {
        const incoming = importJson(text) // throws on schema violation (SPEC §9)
        const { added, changed } = importConflictSummary(data!, incoming)
        const ok =
          changed === 0 ||
          window.confirm(`Import would add ${added} problem(s) and change ${changed} existing record(s). Continue?`)
        if (!ok) return
        const error = importData(text)
        setMessage(error ? `Import failed: ${error}` : `Imported ${added} new, updated ${changed}.`)
      } catch (err) {
        setMessage(`Import failed: ${err instanceof Error ? err.message : 'invalid file'}`)
      }
    })
  }

  const doRepace = () => {
    const inputs: PlanInputs = { hoursPerWeek, level, weakAreas }
    try {
      const result = repace(inputs)
      setMessage(
        result.warnings.length > 0
          ? `Re-paced. ${result.warnings[0].kind}: new projection ${result.plan.projectedCompletion}.`
          : `Re-paced — ${result.plan.order.length} problems remain, projected ${result.plan.projectedCompletion}.`,
      )
    } catch (err) {
      setMessage(`Re-pace failed: ${err instanceof Error ? err.message : 'invalid inputs'}`)
    }
  }

  return (
    <div className="settings">
      <h1>Settings</h1>

      {message && <p className="form-message">{message}</p>}

      <section className="panel">
        <h2>Daily review cap</h2>
        <label>
          Reviews per day
          <input type="number" min={0} max={50} value={cap} onChange={(e) => setCap(Number(e.target.value))} />
        </label>
        <button className="primary" onClick={() => setDailyReviewCap(cap)}>
          Save
        </button>
      </section>

      <section className="panel">
        <h2>Backup &amp; restore</h2>
        <p className="muted">Your progress lives in this browser. Export regularly — notes are irreplaceable.</p>
        <button className="primary" onClick={doExport}>
          Export JSON
        </button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && onImportFile(e.target.files[0])} />
        <button onClick={() => fileRef.current?.click()}>Import JSON</button>
      </section>

      <section className="panel">
        <h2>Re-pace</h2>
        <p className="muted">Fresh pacing over the unsolved remainder. All progress is preserved and re-joined by ID.</p>
        <label>
          Hours per week
          <input type="number" min={1} max={40} value={hoursPerWeek} onChange={(e) => setHoursPerWeek(Number(e.target.value))} />
        </label>
        <div className="chip-grid">
          {LEVEL_LABELS.map((label, tier) => (
            <label key={tier} className={`chip chip--toggle${level === tier ? ' active' : ''}`}>
              <input type="radio" name="repace-level" checked={level === tier} onChange={() => setLevel(tier as 0 | 1 | 2 | 3)} />
              {label}
            </label>
          ))}
        </div>
        <button className="primary" onClick={doRepace}>
          Re-pace journey
        </button>
      </section>

      <section className="panel">
        <h2>Content</h2>
        <p>
          Content version: <code>{data!.contentVersion}</code> — {content.problems.length} problems,{' '}
          {orphans.length} orphan record{orphans.length === 1 ? '' : 's'}
        </p>
        {orphans.length > 0 && (
          <>
            <p className="muted">
              Orphans are progress records for problems removed in a content refresh. Their notes stay until you
              clean up.
            </p>
            <button onClick={() => setMessage(`Removed ${cleanOrphans()} orphan record(s).`)}>Clean up orphans</button>
          </>
        )}
      </section>
    </div>
  )
}
