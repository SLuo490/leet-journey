# Leet Journey

A zero-backend static web app that generates a **personalized, full-mastery LeetCode
roadmap** from a short intake (time commitment, self-assessed level, known weak areas)
and presents it as an interactive journey with progress tracking, spaced review, and
local notes. See [SPEC.md](SPEC.md) for the full approved design.

## Quick start

```sh
npm install
npm run dev        # local dev server
npm test           # vitest unit tests (pure logic + storage + import script)
npm run build      # static bundle in dist/ — deploy anywhere
```

## Content pipeline (dev-time)

The app never mutates content. Refreshing the problem library is a deliberate,
reviewable act:

```sh
npm run import     # content/curated.json → src/data/content.json (hydrates via alfa-leetcode-api)
npm run import -- --fixture   # offline: uses recorded responses in scripts/fixtures/leetcode/
```

The import script writes `src/data/content.json` **atomically** (previous file is
untouched on failure) and fails loudly if a curated slug cannot be resolved. Review the
git diff, then commit.

Problem metadata (numeric id, title, difficulty, tags) is hydrated from the documented
[alfa-leetcode-api](https://github.com/alfaarghya/alfa-leetcode-api) REST service — a
deliberate swap out of the fragile unofficial `leetcode.com/graphql` endpoint. The base
URL is overridable with `LEET_API_BASE` (e.g. point it at a local
`docker run alfaarghya/alfa-leetcode-api`). The app's stable key stays the numeric
`Problem.id` (sourced from the API's `questionFrontendId`), so switching data sources
never touches the app or any user's progress records.

`content/curated.json` is hand-maintained: the ~20-topic taxonomy (fixed pedagogical
order) plus one entry per problem (`slug`, optional `primaryTopic` override, optional
`note`). The current file seeds the starter core (~100 problems spanning the ~20-topic
taxonomy, with a genuine Easy → Medium → Hard ramp per topic); the full ~600–900 problem
library grows via incremental curation PRs — curation work never blocks app development
(SPEC §5.1).

## Layout

```
content/curated.json        hand-maintained curation (taxonomy + problem slugs)
scripts/import.mjs          dev-time importer (fixture mode for offline/CI)
src/data/content.json       generated, read-only input to the app
src/lib/generator.ts        pure fn: intake → Plan (ordering, pacing, feasibility)
src/lib/review.ts           pure fn: AppData + date → review queue (SM-2-lite)
src/lib/storage.ts          IndexedDB wrapper + JSON export/import validation
src/state/                  AppData context (browser-side state)
src/views/                  onboarding / dashboard / topic / problem / settings
```

All smart logic lives in `src/lib` as pure functions over plain data shapes — fully
unit-testable without a browser (SPEC §3).
