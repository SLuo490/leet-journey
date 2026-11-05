/**
 * Browser persistence (SPEC §4, §9): a thin async wrapper over IndexedDB.
 * IndexedDB rather than localStorage because user notes can outgrow the ~5 MB
 * quota mid-journey, and a silent quota failure is exactly the data-loss case
 * the rest of the design prevents. JSON export/import is the portability story.
 */
import type { AppData, Plan, ProgressRecord } from '../types'

export interface Storage {
  load(): Promise<AppData | null>
  save(data: AppData): Promise<void>
}

const DB_NAME = 'leet-journey'
const DB_VERSION = 1
const STORE = 'app-data'
const KEY = 'main'

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('failed to open IndexedDB'))
  })
}

/** The default browser storage. Inject fakes in tests (see fake-indexeddb). */
export function createIndexedDbStorage(name = DB_NAME): Storage {
  return {
    async load() {
      const db = await openDb(name)
      try {
        return await new Promise<AppData | null>((resolve, reject) => {
          const request = db.transaction(STORE).objectStore(STORE).get(KEY)
          request.onsuccess = () => resolve((request.result as AppData | undefined) ?? null)
          request.onerror = () => reject(request.error ?? new Error('failed to load app data'))
        })
      } finally {
        db.close()
      }
    },
    async save(data) {
      const db = await openDb(name)
      try {
        await new Promise<void>((resolve, reject) => {
          const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(data, KEY)
          request.onsuccess = () => resolve()
          request.onerror = () => reject(request.error ?? new Error('failed to save app data'))
        })
      } finally {
        db.close()
      }
    },
  }
}

/** A pristine AppData for a first run (SPEC §4: plan null until onboarding). */
export function createDefaultAppData(contentVersion: string): AppData {
  return { contentVersion, plan: null, progress: {}, settings: { dailyReviewCap: 5 } }
}

// ---------------------------------------------------------------------------
// JSON export / import (SPEC §9) — the portability/backup mechanism.
// ---------------------------------------------------------------------------

export const EXPORT_FORMAT = 'leet-journey/export'
const EXPORT_VERSION = 1

export interface ExportDoc {
  format: string
  version: number
  exportedAt: string // ISO timestamp
  data: AppData
}

export function exportJson(data: AppData, now = new Date()): string {
  const doc: ExportDoc = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), data }
  return JSON.stringify(doc, null, 2)
}

const STATES = ['not_started', 'in_progress', 'solved', 'stuck'] as const
const QUALITIES = ['clean', 'hints', 'solution'] as const

function isRecord(value: unknown): value is ProgressRecord {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    Number.isInteger(r.problemId) &&
    STATES.includes(r.state as (typeof STATES)[number]) &&
    typeof r.parked === 'boolean' &&
    Number.isInteger(r.reviewCount) &&
    (r.reviewCount as number) >= 0 &&
    typeof r.lastTouchedAt === 'string' &&
    (r.solveQuality === undefined || QUALITIES.includes(r.solveQuality as (typeof QUALITIES)[number]))
  )
}

function isPlan(value: unknown): value is Plan {
  if (typeof value !== 'object' || value === null) return false
  const p = value as Record<string, unknown>
  return (
    typeof p.id === 'string' &&
    typeof p.createdAt === 'string' &&
    Array.isArray(p.order) &&
    (p.order as unknown[]).every((id) => Number.isInteger(id)) &&
    Array.isArray(p.weeklyTargets) &&
    (p.weeklyTargets as unknown[]).every((n) => Number.isInteger(n)) &&
    typeof p.projectedCompletion === 'string' &&
    typeof p.inputs === 'object' &&
    p.inputs !== null
  )
}

/** Validate a parsed export document; throws with a human-readable reason. */
export function validateExportDoc(doc: unknown): AppData {
  if (typeof doc !== 'object' || doc === null) throw new Error('not a JSON object')
  const d = doc as Record<string, unknown>
  if (d.format !== EXPORT_FORMAT) throw new Error(`not a Leet Journey export (format: ${String(d.format)})`)
  if (d.version !== EXPORT_VERSION) throw new Error(`unsupported export version ${String(d.version)}`)
  const data = d.data as Record<string, unknown> | undefined
  if (typeof data !== 'object' || data === null) throw new Error('missing "data"')
  if (typeof data.contentVersion !== 'string') throw new Error('missing contentVersion')
  if (data.plan !== null && !isPlan(data.plan)) throw new Error('invalid plan')
  if (typeof data.progress !== 'object' || data.progress === null) throw new Error('missing progress')
  for (const [key, value] of Object.entries(data.progress as Record<string, unknown>)) {
    if (!isRecord(value)) throw new Error(`invalid progress record for problem ${key}`)
  }
  const settings = data.settings as Record<string, unknown> | undefined
  if (typeof settings !== 'object' || settings === null || !Number.isInteger(settings.dailyReviewCap)) {
    throw new Error('invalid settings')
  }
  // Normalize: fill optional fields so old/partial imports behave.
  const progress: Record<number, ProgressRecord> = {}
  for (const [key, raw] of Object.entries(data.progress as Record<string, unknown>)) {
    const record = raw as ProgressRecord
    progress[Number(key)] = {
      ...record,
      parked: record.parked ?? false,
      reviewCount: record.reviewCount ?? 0,
      notes: typeof record.notes === 'string' ? record.notes : '',
    }
  }
  return {
    contentVersion: data.contentVersion,
    plan: (data.plan as Plan | null) ?? null,
    progress,
    settings: { dailyReviewCap: Number(settings.dailyReviewCap) },
  }
}

/** Parse + validate an export file's text. Throws on any schema violation (SPEC §9). */
export function importJson(text: string): AppData {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    throw new Error('not valid JSON')
  }
  return validateExportDoc(doc)
}

/** Which problems an import would add/change — the UI asks before overwriting (SPEC §9). */
export function importConflictSummary(existing: AppData, incoming: AppData): { added: number; changed: number } {
  let added = 0
  let changed = 0
  for (const [id, record] of Object.entries(incoming.progress)) {
    const current = existing.progress[Number(id)]
    if (!current) added++
    else if (JSON.stringify(current) !== JSON.stringify(record)) changed++
  }
  return { added, changed }
}
