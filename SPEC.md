# Leet Journey — Specification

**Date:** 2026-10-31
**Status:** Approved design (interviewed 2026-10-31)

A zero-backend static web application that generates a **personalized, full-mastery
LeetCode roadmap** from a short intake (time commitment, self-assessed level, known weak
areas) and then presents it as an interactive journey with progress tracking, spaced
review, and local notes — taking a beginner to mastery of LeetCode-style problems across
every major topic, including Hard.

---

## 1. Purpose & Success Criteria

- **User:** a beginner at algorithmic problem-solving, studying part-time (~2–10 h/week)
  over a horizon of 12+ months.
- **Promise:** the app always answers _"what do I do today?"_ with a stable,
  understandable path — and consolidates learning through spaced review rather than
  one-shot completion.
- **Success:** the user follows the journey to its end (~600–900 curated problems,
  all major topics with genuine Easy→Medium→Hard ramps) and can solve Medium-difficulty
  interview problems confidently, with Hard pattern recognition along the way.

## 2. Goals / Non-Goals

**Goals (v1):**

- Personalized roadmap generation (time + level + weak areas → ordered plan with pacing).
- Interactive journey: dashboard, topic map, problem pages, free navigation.
- Progress tracking in the browser (4 states + solve quality + notes), fully offline.
- Spaced-review queue with graduation, parking, and a daily cap.
- First-class JSON export/import; safe behavior through content refreshes.

**Non-goals (v1 — designed-for, not built):**

- Hints/solutions content layer (data fields reserved; hand-written hints for the
  frequency core is a v1.5 candidate).
- Accounts, sync backend, multi-device (storage layer is swappable for a later sync story).
- Streaks and time-spent tracking.
- PWA installability (responsive layout _is_ in scope — usable in a phone browser).

## 3. Architecture

```
content/curated.json (repo, hand-maintained problem slugs + curation overrides)
        │  import script (dev-time: `npm run import`)
        ▼
src/data/content.json (static, read-only input to the app)
        │
        ├──► Generator (pure fn): intake ──► Plan
        │
        └──► Journey views (dashboard / topic / problem / settings)
                     │  status changes, notes
                     ▼
              Progress store (IndexedDB) ◄── review-queue scheduler (pure fn)
```

**Principles:**

1. **Content is read-only.** The app never mutates it; refreshes are a deliberate
   dev-time act (import script → git diff → commit).
2. **All smart logic is pure functions** — generator, review scheduler, drift detection —
   operating on plain data shapes. Fully unit-testable without a browser.
3. **Progress records are keyed by problem ID** and persist through content changes.
4. **The review queue is computed, never stored** — a pure function of `AppData` +
   today's date, so it cannot drift out of sync. Likewise, **"next up" is computed** as
   the first problem in `plan.order` that is not solved/graduated — no stored cursor.

**Stack:** React + Vite + TypeScript. No backend. `npm run dev` locally;
`npm run build` → any static host.

## 4. Data Model

```ts
type Difficulty = "Easy" | "Medium" | "Hard";
type SolveQuality = "clean" | "hints" | "solution";
type ProblemState = "not_started" | "in_progress" | "solved" | "stuck";

interface Topic {
  id: string; // slug, e.g. 'sliding-window'
  name: string;
  pedagogicalOrder: number; // fixed sequence position
  prerequisites: string[]; // topic ids that should come first (mostly empty)
  description: string;
}

interface Problem {
  // hydrated by the import script; read-only
  id: number; // LeetCode numeric id — the stable key (from the API's questionFrontendId)
  slug: string; // for the LeetCode URL
  title: string;
  difficulty: Difficulty;
  topics: string[]; // mapped from alfa-leetcode-api tags → our taxonomy
  primaryTopic: string; // ordering topic (see §5.4)
  url: string;
  hints: string[]; // reserved — empty in v1
  solution: null; // reserved — null in v1
}

interface PlanInputs {
  hoursPerWeek: number;
  deadline?: string; // ISO date, optional
  level: 0 | 1 | 2 | 3; // see §6.2
  weakAreas: string[]; // topic ids
}

interface Plan {
  id: string;
  createdAt: string;
  inputs: PlanInputs;
  order: number[]; // problem ids, canonical sequence
  weeklyTargets: number[]; // cumulative solved-count checkpoints per week
  projectedCompletion: string; // ISO date
}

interface ProgressRecord {
  problemId: number;
  state: ProblemState;
  parked: boolean;
  solveQuality?: SolveQuality; // set when state becomes 'solved'
  reviewCount: number; // times resurfaced & re-attempted
  lastTouchedAt: string;
  stuckSince?: string; // set when state becomes 'stuck'
  parkedAt?: string;
  graduatedAt?: string; // terminal review state (see §8)
  notes: string; // user's local notes — the irreplaceable data
}

interface AppData {
  contentVersion: string; // stamp from content.json, for refresh awareness
  plan: Plan | null; // null until onboarding completes
  progress: Record<number, ProgressRecord>;
  settings: { dailyReviewCap: number }; // default 5
}
```

**Storage:** IndexedDB via a thin async wrapper (interface: `load(): Promise<AppData>`,
`save(data: AppData): Promise<void>`). IndexedDB rather than `localStorage` because
user notes can outgrow the ~5 MB quota mid-journey, and a silent quota failure is
exactly the data-loss case the rest of the design prevents. JSON export/import is the
portability/backup mechanism (see §9).

## 5. Content Pipeline (dev-time)

1. **Curated slug list** — `content/curated.json`: hand-maintained, reviewable in PRs.
   Each entry: `{ slug, primaryTopic? (override), note? }`. Seeded from the famous
   frequency lists (NeetCode 150, Grind 75, Blind 75), then extended per-topic so every
   topic has a genuine Easy → Medium → Hard ramp. Expected final size: **~600–900
   problems** (hybrid curation: frequency-based core + coverage-based fill).
   **v1 ships with the seeded core** (the famous lists + initial per-topic ramps); the
   library grows toward full coverage via incremental PRs — curation work never blocks
   app development.
2. **Import script** — `npm run import`: for each slug, fetches LeetCode metadata
   (numeric id, title, difficulty, tags) from the documented **alfa-leetcode-api** REST
   service (a deliberate swap out of the fragile unofficial `leetcode.com/graphql`
   endpoint); the numeric id comes from the API's `questionFrontendId` — the app's
   stable key, so switching data sources never touches the app or user progress. Maps
   tags → our ~20-topic taxonomy; writes `src/data/content.json` **atomically**
   (previous file untouched on failure — the script fails loudly). All endpoint
   fragility is isolated here, in a tool run deliberately.
3. **Taxonomy:** ~20 topics in fixed pedagogical order (representative sequence:
   arrays & hashing → strings → two pointers → sliding window → prefix sum → stacks &
   queues → linked lists → binary search → trees/BST → heaps → backtracking → tries →
   DP fundamentals → DP advanced → graphs → union-find → intervals → bits & math →
   misc/advanced). The exact list and per-topic ramps live in the curated file — a
   curation detail, not an app concern.
4. **Refresh workflow:** re-run the script → review git diff → commit. The app handles
   removed/changed problems per §9; nothing else changes.

### 5.4 Primary-topic rule

A problem may carry multiple tags, but the roadmap orders it under exactly **one**
primary topic: first match in canonical topic priority, overridable per-problem in the
curated list. The topic map shows each problem under exactly one topic — no
double-counting, so "topic complete" is unambiguous.

## 6. Generator (pure function: intake → Plan)

### 6.1 Inputs

- **Time:** hours/week + optional deadline date.
- **Level** (4-tier self-assessment): `0` true beginner · `1` solves Easies ·
  `2` some Mediums · `3` comfortable with Mediums.
- **Weak areas:** multi-select from the topic taxonomy.

### 6.2 Algorithm

1. Validate inputs.
2. **Starting offset:** level tier maps to an offset into the canonical sequence (tier 0
   starts at zero; higher tiers skip ahead of warmups already mastered) — a single
   tunable constants table, like the pacing estimates.
3. **Ordering:** topics in pedagogical order; within a topic, problems ramp
   Easy → Medium → Hard (stable sort by difficulty, then LeetCode id). Weak-area topics
   are promoted earlier — but never before their declared `prerequisites`.
4. **Pacing:** minutes-per-problem estimates by difficulty (single constants table:
   ~40 Easy / ~75 Medium / ~120 Hard, inclusive of review) → problems/week →
   `weeklyTargets[]` (cumulative checkpoints) and `projectedCompletion`.
5. **Feasibility check:** if a deadline is given and the computed pace cannot meet it,
   the generator **warns** with the real number and the hours/week that would meet it —
   never a silent false promise.
6. Emit `Plan`.

### 6.3 Re-pace (mid-journey)

Re-running the generator recomputes order/pacing over **unsolved** problems with fresh
inputs, producing a new `Plan`. **All `ProgressRecord`s are preserved and re-joined by
ID** — progress is never lost; only the remainder re-paces. Triggered from settings, or
suggested by drift detection (§8.4).

## 7. Journey UX

### 7.1 Onboarding (first run only)

Intake form (the three §6.1 inputs) → **plan preview** (topic order, projected
completion, what week 1 looks like) → confirm → dashboard.

### 7.2 Dashboard

- **Today view:** next-up problems in canonical order + review items due today (§8) +
  overall progress (X/Y solved, projected completion date).
- **Topic map:** grid of topics with status (untouched / in-flight / complete); click
  through to topic view. Each problem appears under exactly one topic (§5.4).
- **Solve-quality distribution:** clean / hints / solution split (no streaks, no
  timers in v1).

### 7.3 Topic view

Problems in ramp order with status chips; free navigation to any problem at any time —
the canonical order _guides_, it does not _gate_. Out-of-order solves are tracked
normally (they don't advance the main cursor, but they feed review signal).

### 7.4 Problem page

Title, difficulty, topics, prominent **"Open on LeetCode"**, status controls
(start / solve + quality picker / stuck / park), notes field, attempt history. The app
is a map and a memory — not a solution manual (hints/solution fields reserved, §2).

### 7.5 Settings

Export/import JSON · orphan cleanup (§9) · re-pace (§6.3) · content version display ·
daily review cap.

## 8. Review System (pure function of `AppData` + date)

- **Solved problems** resurface on spaced interval ladders weighted by solve quality
  (SM-2-lite):

  | quality  | ladder                                        |
  | -------- | --------------------------------------------- |
  | clean    | 1d → 3d → 7d → 14d → **graduated**            |
  | hints    | 1d → 2d → 5d → 10d → 21d → **graduated**      |
  | solution | 1d → 1d → 3d → 7d → 14d → 30d → **graduated** |

  A clean re-solve accelerates the ladder; failing a review drops the problem back to
  `stuck`. **Graduated is terminal** — consolidated problems stop resurfacing.

- **Stuck problems** resurface every ~3 days until solved or parked; the app
  **suggests parking** after 14 stuck-days without progress (user decides).
- **Parked problems** resurface after ~28 days or at the next milestone (a milestone =
  "next up" entering a new topic block); unparking is one click.
- **In-progress problems** appear as "resume" items in the today view.
- **Daily cap:** default 5 reviews/day (tunable in settings) — the guardrail that keeps
  a 12-month journey from becoming review overload. Priority when over cap: stuck >
  due-for-review (oldest first) > parked resurfaces.

### 8.4 Pace-drift detection

When `projectedCompletion` (recomputed from actual pace) slips >20% past the plan's
projection, a non-intrusive **banner** on the dashboard offers re-pace (§6.3).

## 9. Edge Cases & Invariants

| Situation                              | Behavior                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Browser data lost / new machine        | First-class JSON **export/import**; import validates schema and on conflict _asks_ rather than silently overwriting |
| Content refreshed, problem removed     | Orphan records **preserved** (notes included), hidden from dashboard, explicit cleanup in settings                  |
| Difficulty/tags changed in content     | Display follows content; history and notes stay intact                                                              |
| Infeasible deadline at generation      | Generator warns with the real number; user adjusts inputs                                                           |
| Pace drift mid-journey                 | Banner + re-pace suggestion; **progress never lost, only the remainder re-paces**                                   |
| Stuck too long                         | Parking suggested at 14 days; parked items resurface on schedule                                                    |
| Import script fails (endpoint changed) | Fails loudly; previous `content.json` untouched (atomic write)                                                      |
| Every plan problem solved/graduated    | Terminal "journey complete" state: full stats + one-click export of the whole journey (notes included)              |

## 10. Testing Strategy

- **Vitest unit tests** on all pure logic:
  - Generator: ordering, pacing math, feasibility warning, re-pace preservation.
  - Review scheduler: interval ladders, graduation, daily cap + priority, parking
    resurface, drift detection.
  - Storage layer: export/import round-trip, orphan preservation, schema validation.
- **Import script** tested against recorded fixtures — no network in CI.
- A handful of **component smoke tests** (status controls, dashboard rendering) + a
  manual checklist for first-run onboarding and the content-refresh flow.

## 11. Decisions Log (from design interview, 2026-10-31)

| #   | Decision            | Choice                                          | Rationale (one line)                                                      |
| --- | ------------------- | ----------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | Artifact form       | Web app + generator (B+D)                       | Roadmap as data lets generation and journey share one source of truth     |
| 2   | Mastery scope       | Full mastery incl. Hard (~600–900 problems)     | User's stated goal; 12+ month horizon accepted                            |
| 3   | Content source      | Import script (alfa-leetcode-api) → static JSON | Offline app; documented public API; fragility isolated to a dev-time tool |
| 4   | Progress storage    | Browser-only + export/import                    | No backend/accounts for a one-desk learning tool; backup is first-class   |
| 5   | Generator inputs    | Time + level + weak areas                       | Level most changes the output; weak areas add targeted emphasis           |
| 6   | Roadmap behavior    | Fixed order + review queue                      | Stable path answers "what now?"; adaptivity lives in the queue            |
| 7   | Curation            | Hybrid frequency core + coverage fill           | Must-know problems first; every topic gets a real ramp                    |
| 8   | Status model        | 4 states + solve quality                        | Quality is the signal that makes spaced review meaningful                 |
| 9   | Problem page        | Minimal + local notes                           | App is a map, not a solution manual; hints/solutions reserved             |
| 10  | Stuck escape valve  | Parking w/ auto-suggestion at 14d               | Move on without guilt; nothing forgotten                                  |
| 11  | Out-of-order solves | Allowed, guided default                         | Curiosity is a learning engine; roadmap guides, doesn't gate              |
| 12  | Dashboard           | Today view + topic map + quality split          | The map is the heart of the roadmap mental model                          |
| 13  | Pace drift          | Detect >20% slip → suggest re-pace              | Plans that silently rot get abandoned; progress preserved                 |
| 14  | Content refresh     | Orphan preservation, never silent delete        | Notes are irreplaceable; metadata is re-fetchable                         |
| 15  | Tech stack          | React + Vite + TypeScript                       | User preference; zero-backend static deployment                           |
