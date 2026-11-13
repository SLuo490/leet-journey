#!/usr/bin/env node
/**
 * Dev-time content pipeline (SPEC §5):
 *
 *   content/curated.json  ──►  src/data/content.json
 *
 * For each curated problem slug, hydrates LeetCode metadata (numeric id, title,
 * difficulty, tags) from the **alfa-leetcode-api** REST service (a documented
 * public API — a deliberate swap out of the fragile unofficial
 * `leetcode.com/graphql` endpoint), maps tags → our ~20-topic taxonomy (§5.3),
 * applies per-problem `primaryTopic` overrides (§5.4), and writes
 * `src/data/content.json` **atomically**: the previous file is untouched if
 * anything fails, and the script fails loudly on any unresolvable slug.
 *
 * The app's stable key is the numeric `Problem.id`, sourced from the API's
 * `questionFrontendId` — so switching data sources never touches the app or
 * any user's progress records.
 *
 * All endpoint fragility is isolated in this deliberately-run tool (SPEC §3).
 *
 * Usage:
 *   node scripts/import.mjs               # fetch from alfa-leetcode-api (network)
 *   node scripts/import.mjs --fixture     # offline: read recorded responses from
 *                                         #   scripts/fixtures/leetcode/<slug>.json
 *
 * Env:
 *   LEET_API_BASE   base URL override (default: the hosted service; point it at
 *                   a local `docker run alfaarghya/alfa-leetcode-api` for tests)
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CURATED_PATH = join(ROOT, "content", "curated.json");
const CONTENT_DIR = join(ROOT, "src", "data");
const CONTENT_PATH = join(CONTENT_DIR, "content.json");
const FIXTURE_DIR = join(ROOT, "scripts", "fixtures", "leetcode");

/**
 * alfa-leetcode-api base URL. Overridable via LEET_API_BASE so the importer and
 * its tests can run against a local instance (e.g. a dockerized copy on :3000)
 * instead of the hosted free service.
 */
const API_BASE = (
  process.env.LEET_API_BASE ?? "https://alfa-leetcode-api.onrender.com"
).replace(/\/+$/, "");

/**
 * alfa-leetcode-api tag slug → taxonomy topic (§5.3). alfa tags are kebab-case
 * slugs (e.g. `hash-table`, `heap-priority-queue`), distinct from LeetCode's
 * official snake_case names. Unmapped tags contribute nothing (fallback below).
 */
export const TAG_TO_TOPIC = {
  array: "arrays-hashing",
  "hash-table": "arrays-hashing",
  string: "strings",
  "two-pointers": "two-pointers",
  "sliding-window": "sliding-window",
  "prefix-sum": "prefix-sum",
  stack: "stacks-queues",
  queue: "stacks-queues",
  "linked-list": "linked-lists",
  "binary-search": "binary-search",
  tree: "trees-bst",
  "binary-tree": "trees-bst",
  "binary-search-tree": "trees-bst",
  heap: "heaps",
  "heap-priority-queue": "heaps",
  backtracking: "backtracking",
  trie: "tries",
  "dynamic-programming": "dp-fundamentals",
  memoization: "dp-fundamentals",
  graph: "graphs",
  "depth-first-search": "graphs",
  "breadth-first-search": "graphs",
  "topological-sort": "graphs",
  "union-find": "union-find",
  "bit-manipulation": "bits",
  math: "math",
};

/** Topic used when a problem's tags map to nothing in our taxonomy. */
export const FALLBACK_TOPIC = "misc-advanced";

/**
 * Primary-topic rule (§5.4): a problem may carry many tags, but the roadmap
 * orders it under exactly one topic — first match in canonical (pedagogical)
 * order, overridable per-problem in the curated list.
 */
export function resolvePrimaryTopic(tagNames, topics, override) {
  if (override !== undefined && override !== null) {
    if (!topics.some((t) => t.id === override)) {
      throw new Error(
        `primaryTopic override "${override}" is not a known topic id`,
      );
    }
    return override;
  }
  const mapped = new Set();
  for (const tag of tagNames) {
    const topic = TAG_TO_TOPIC[tag];
    if (topic) mapped.add(topic);
  }
  const canonical = [...topics].sort(
    (a, b) => a.pedagogicalOrder - b.pedagogicalOrder,
  );
  for (const topic of canonical) {
    if (mapped.has(topic.id)) return topic.id;
  }
  return FALLBACK_TOPIC;
}

/** Mapped topic ids for a problem (deduped, canonical order) — the `topics` field. */
export function mapTopics(tagNames, topics) {
  const mapped = new Set();
  for (const tag of tagNames) {
    const topic = TAG_TO_TOPIC[tag];
    if (topic) mapped.add(topic);
  }
  return [...mapped].sort(
    (a, b) =>
      topics.find((t) => t.id === a).pedagogicalOrder -
      topics.find((t) => t.id === b).pedagogicalOrder,
  );
}

function loadCurated(path = CURATED_PATH) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(raw.topics) || !Array.isArray(raw.problems)) {
    throw new Error(
      `curated file must have "topics" and "problems" arrays: ${path}`,
    );
  }
  const topicIds = new Set(raw.topics.map((t) => t.id));
  if (topicIds.size !== raw.topics.length)
    throw new Error("duplicate topic ids in curated file");
  const seen = new Set();
  for (const entry of raw.problems) {
    if (typeof entry.slug !== "string" || entry.slug.length === 0) {
      throw new Error(
        `curated entry is missing a LeetCode slug: ${JSON.stringify(entry)}`,
      );
    }
    if (seen.has(entry.slug))
      throw new Error(`duplicate problem slug ${entry.slug} in curated file`);
    seen.add(entry.slug);
    if (entry.primaryTopic !== undefined && !topicIds.has(entry.primaryTopic)) {
      throw new Error(
        `problem ${entry.slug}: primaryTopic "${entry.primaryTopic}" is not a known topic id`,
      );
    }
  }
  return raw;
}

/** Hydrate one problem from alfa-leetcode-api (network) or a recorded fixture. */
async function fetchQuestion(slug, { fixture }) {
  if (fixture) {
    const file = join(FIXTURE_DIR, `${slug}.json`);
    if (!existsSync(file)) {
      throw new Error(
        `no fixture for ${slug} (${file}) — record one, or run without --fixture`,
      );
    }
    return parseQuestion(JSON.parse(readFileSync(file, "utf8")), slug);
  }
  const url = `${API_BASE}/select?titleSlug=${encodeURIComponent(slug)}`;
  let res;
  try {
    res = await fetch(url, { headers: { accept: "application/json" } });
  } catch (err) {
    throw new Error(
      `network error fetching ${slug} (${url}): ${err.message}; previous content.json left untouched`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `alfa-leetcode-api responded ${res.status} for ${slug} — ${await describeFailure(res)}; previous content.json left untouched`,
    );
  }
  return parseQuestion(await res.json(), slug);
}

/**
 * Turn a non-2xx response into a short, actionable detail string so a broken or
 * renamed endpoint is diagnosable without re-running the network call by hand.
 */
async function describeFailure(res) {
  let text = "";
  try {
    text = await res.text();
  } catch {
    // body unreadable — fall through to the status-only hint below
  }
  return text
    ? `endpoint may have changed: ${text.slice(0, 200)}`
    : "endpoint may have changed";
}

/**
 * Validate and normalize one alfa `/select` response. The API returns
 * `questionFrontendId` as a string; we coerce it to the numeric stable key.
 */
function parseQuestion(payload, expectedSlug) {
  if (!payload || payload.titleSlug !== expectedSlug) {
    throw new Error(
      `could not resolve "${expectedSlug}" from alfa-leetcode-api response`,
    );
  }
  const id = Number(payload.questionFrontendId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error(
      `problem ${expectedSlug}: unexpected questionFrontendId ${JSON.stringify(
        payload.questionFrontendId,
      )}`,
    );
  }
  if (!["Easy", "Medium", "Hard"].includes(payload.difficulty)) {
    throw new Error(
      `problem ${expectedSlug}: unexpected difficulty "${payload.difficulty}"`,
    );
  }
  if (
    typeof payload.questionTitle !== "string" ||
    payload.questionTitle.length === 0
  ) {
    throw new Error(`problem ${expectedSlug}: missing questionTitle`);
  }
  return {
    id,
    slug: payload.titleSlug,
    title: payload.questionTitle,
    difficulty: payload.difficulty,
    tags: (payload.topicTags ?? []).map((t) => t.slug).filter(Boolean),
  };
}

/**
 * Build the full content document. Pure with respect to `fetched` so it is
 * unit-testable; the async network/fixture layer feeds it (keyed by slug).
 */
export function buildContent(curated, fetched) {
  const topics = curated.topics;
  const problems = curated.problems.map((entry) => {
    const f = fetched[entry.slug];
    if (!f) throw new Error(`missing hydrated metadata for ${entry.slug}`);
    return {
      id: f.id,
      slug: f.slug,
      title: f.title,
      difficulty: f.difficulty,
      topics: mapTopics(f.tags, topics),
      primaryTopic: resolvePrimaryTopic(
        f.tags,
        topics,
        entry.primaryTopic ?? null,
      ),
      url: `https://leetcode.com/problems/${f.slug}/`,
      // Reserved content layer — empty in v1 (SPEC §2, §4).
      hints: [],
      solution: null,
    };
  });
  problems.sort((a, b) => a.id - b.id); // stable, diff-friendly
  return { topics, problems };
}

/** Version stamp: date + short hash of the document body (SPEC §4 `contentVersion`). */
export function stampVersion(doc) {
  const body = JSON.stringify({ topics: doc.topics, problems: doc.problems });
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 8);
  return `${new Date().toISOString().slice(0, 10)}-${hash}`;
}

/**
 * Run the pipeline. `opts.fixture` switches to recorded responses; `opts.paths`
 * overrides defaults (used by tests). Returns the written document.
 */
export async function runImport(opts = {}) {
  const curatedPath = opts.curatedPath ?? CURATED_PATH;
  const outPath = opts.outPath ?? CONTENT_PATH;
  const curated = loadCurated(curatedPath);

  if (opts.fixture) {
    const have = new Set(
      readdirSync(FIXTURE_DIR).map((f) => f.replace(/\.json$/, "")),
    );
    for (const entry of curated.problems) {
      if (!have.has(entry.slug)) {
        throw new Error(
          `fixture mode: no recorded response for ${entry.slug} — record scripts/fixtures/leetcode/${entry.slug}.json first`,
        );
      }
    }
  }

  const fetched = {};
  for (const entry of curated.problems) {
    fetched[entry.slug] = await fetchQuestion(entry.slug, {
      fixture: Boolean(opts.fixture),
    });
    if (!opts.fixture) await new Promise((r) => setTimeout(r, 250)); // be polite to the hosted service
  }

  const { topics, problems } = buildContent(curated, fetched);
  const doc = { version: stampVersion({ topics, problems }), topics, problems };

  // Atomic write (SPEC §5.2): temp file in the same directory, then rename.
  mkdirSync(dirname(outPath), { recursive: true });
  const tmp = `${outPath}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n");
  renameSync(tmp, outPath);
  return doc;
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const fixture = process.argv.includes("--fixture");
  runImport({ fixture })
    .then((doc) => {
      console.log(
        `✓ wrote ${CONTENT_PATH} — version ${doc.version}, ${doc.problems.length} problems, ${doc.topics.length} topics`,
      );
    })
    .catch((err) => {
      console.error(`✗ import failed: ${err.message}`);
      console.error("  previous content.json left untouched (atomic write).");
      // Set the exit code but do NOT call process.exit(): a hard exit while the
      // fetch keep-alive socket is still closing trips a libuv assertion on
      // Windows ("!(handle->flags & UV_HANDLE_CLOSING)", src/win/async.c). Letting
      // the event loop drain closes the handle cleanly and still yields exit 1.
      process.exitCode = 1;
    });
}
