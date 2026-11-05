#!/usr/bin/env node
/**
 * Dev-time content pipeline (SPEC §5):
 *
 *   content/curated.json  ──►  src/data/content.json
 *
 * For each curated problem ID, hydrates LeetCode metadata (title, slug,
 * difficulty, tags), maps tags → our ~20-topic taxonomy (§5.3), applies
 * per-problem `primaryTopic` overrides (§5.4), and writes
 * `src/data/content.json` **atomically**: the previous file is untouched if
 * anything fails, and the script fails loudly on any unresolvable ID.
 *
 * All endpoint fragility is isolated in this deliberately-run tool (SPEC §3).
 *
 * Usage:
 *   node scripts/import.mjs               # fetch from leetcode.com (network)
 *   node scripts/import.mjs --fixture     # offline: read recorded responses from
 *                                         #   scripts/fixtures/leetcode/<id>.json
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

/** LeetCode's unofficial GraphQL endpoint. May change; that is by design (SPEC §9). */
const GRAPHQL_URL = "https://leetcode.com/graphql";
const LIST_QUERY = `
query LeetJourneyImport($questionFrontendId: String!) {
  questionList(questionFrontendId: $questionFrontendId) {
    questions {
      questionFrontendId
      titleSlug
      title
      difficulty
      tags { name }
    }
  }
}`;

/** LeetCode tag → taxonomy topic (§5.3). Unmapped tags contribute nothing (fallback below). */
export const TAG_TO_TOPIC = {
  array: "arrays-hashing",
  hash_table: "arrays-hashing",
  string: "strings",
  two_pointers: "two-pointers",
  sliding_window: "sliding-window",
  prefix_sum: "prefix-sum",
  stack: "stacks-queues",
  queue: "stacks-queues",
  linked_list: "linked-lists",
  binary_search: "binary-search",
  tree: "trees-bst",
  binary_tree: "trees-bst",
  heap: "heaps",
  priority_queue: "heaps",
  backtracking: "backtracking",
  trie: "tries",
  dynamic_programming: "dp-fundamentals",
  memoization: "dp-fundamentals",
  graph: "graphs",
  depth_first_search: "graphs",
  breadth_first_search: "graphs",
  topological_sort: "graphs",
  union_find: "union-find",
  interval: "intervals",
  bit_manipulation: "bits",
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
    if (!Number.isInteger(entry.id))
      throw new Error(
        `curated entry with non-integer id: ${JSON.stringify(entry)}`,
      );
    if (seen.has(entry.id))
      throw new Error(`duplicate problem id ${entry.id} in curated file`);
    seen.add(entry.id);
    if (entry.primaryTopic !== undefined && !topicIds.has(entry.primaryTopic)) {
      throw new Error(
        `problem ${entry.id}: primaryTopic "${entry.primaryTopic}" is not a known topic id`,
      );
    }
  }
  return raw;
}

/** Hydrate one problem from LeetCode (network) or a recorded fixture. */
async function fetchQuestion(id, { fixture }) {
  if (fixture) {
    const file = join(FIXTURE_DIR, `${id}.json`);
    if (!existsSync(file)) {
      throw new Error(
        `no fixture for problem ${id} (${file}) — record one, or run without --fixture`,
      );
    }
    return parseQuestion(JSON.parse(readFileSync(file, "utf8")), id);
  }
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // LeetCode rejects the default Node user agent.
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    },
    body: JSON.stringify({
      query: LIST_QUERY,
      variables: { questionFrontendId: String(id) },
    }),
  });
  if (!res.ok) {
    throw new Error(
      `leetcode.com responded ${res.status} for problem ${id} — endpoint may have changed; previous content.json left untouched`,
    );
  }
  return parseQuestion(await res.json(), id);
}

function parseQuestion(payload, expectedId) {
  const q = payload?.data?.questionList?.questions?.[0];
  if (!q || String(q.questionFrontendId) !== String(expectedId)) {
    throw new Error(
      `could not resolve problem ${expectedId} from LeetCode response`,
    );
  }
  if (!["Easy", "Medium", "Hard"].includes(q.difficulty)) {
    throw new Error(
      `problem ${expectedId}: unexpected difficulty "${q.difficulty}"`,
    );
  }
  return {
    id: Number(q.questionFrontendId),
    slug: q.titleSlug,
    title: q.title,
    difficulty: q.difficulty,
    tags: (q.tags ?? []).map((t) => t.name),
  };
}

/**
 * Build the full content document. Pure with respect to `fetched` so it is
 * unit-testable; the async network/fixture layer feeds it.
 */
export function buildContent(curated, fetched) {
  const topics = curated.topics;
  const problems = curated.problems.map((entry) => {
    const f = fetched[entry.id];
    if (!f)
      throw new Error(`missing hydrated metadata for problem ${entry.id}`);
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

  const missing = opts.fixture
    ? readdirSync(FIXTURE_DIR).map((f) => Number(f.replace(".json", "")))
    : [];
  if (opts.fixture) {
    const have = new Set(missing);
    for (const entry of curated.problems) {
      if (!have.has(entry.id)) {
        throw new Error(
          `fixture mode: no recorded response for curated problem ${entry.id} — record scripts/fixtures/leetcode/${entry.id}.json first`,
        );
      }
    }
  }

  const fetched = {};
  for (const entry of curated.problems) {
    fetched[entry.id] = await fetchQuestion(entry.id, {
      fixture: Boolean(opts.fixture),
    });
    if (!opts.fixture) await new Promise((r) => setTimeout(r, 250)); // be polite to leetcode.com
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
      process.exit(1);
    });
}
