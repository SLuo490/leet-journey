import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FALLBACK_TOPIC,
  TAG_TO_TOPIC,
  buildContent,
  mapTopics,
  resolvePrimaryTopic,
  runImport,
  stampVersion,
} from "./import.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// Minimal topic set — only `.id` and `.pedagogicalOrder` are read by the
// tag-mapping helpers, so the rest of the Topic shape is elided.
const topics = [
  { id: "arrays-hashing", pedagogicalOrder: 1 },
  { id: "sliding-window", pedagogicalOrder: 4 },
  { id: "dp-fundamentals", pedagogicalOrder: 13 },
  { id: "misc-advanced", pedagogicalOrder: 20 },
];

describe("resolvePrimaryTopic", () => {
  it("picks the first mapped topic in pedagogical (canonical) order", () => {
    // hash-table → arrays-hashing (1); sliding-window → sliding-window (4).
    expect(
      resolvePrimaryTopic(["hash-table", "sliding-window"], topics, null),
    ).toBe("arrays-hashing");
  });

  it("lets the per-problem override win, even against the canonical order", () => {
    // array → arrays-hashing (1) would otherwise win; the override forces DP.
    expect(
      resolvePrimaryTopic(
        ["array", "dynamic-programming"],
        topics,
        "dp-fundamentals",
      ),
    ).toBe("dp-fundamentals");
  });

  it("rejects an override that is not a known topic id", () => {
    expect(() => resolvePrimaryTopic(["array"], topics, "nope")).toThrow(
      /not a known topic/,
    );
  });

  it("falls back to the misc bucket when no tag maps to our taxonomy", () => {
    expect(resolvePrimaryTopic(["some-unknown-tag"], topics, null)).toBe(
      FALLBACK_TOPIC,
    );
  });

  it("falls back even with an empty tag list", () => {
    expect(resolvePrimaryTopic([], topics, null)).toBe(FALLBACK_TOPIC);
  });
});

describe("mapTopics", () => {
  it("dedupes tags that collapse onto one topic", () => {
    // array and hash-table both map to arrays-hashing.
    expect(mapTopics(["array", "hash-table"], topics)).toEqual([
      "arrays-hashing",
    ]);
  });

  it("returns mapped topics in canonical order, unmapped tags dropped", () => {
    expect(
      mapTopics(
        ["dynamic-programming", "bogus", "array", "sliding-window"],
        topics,
      ),
    ).toEqual(["arrays-hashing", "sliding-window", "dp-fundamentals"]);
  });

  it("returns an empty list when nothing maps", () => {
    expect(mapTopics(["bogus"], topics)).toEqual([]);
  });
});

describe("buildContent", () => {
  const curated = {
    topics,
    problems: [{ slug: "b", primaryTopic: "dp-fundamentals" }, { slug: "a" }],
  };
  const fetched = {
    a: {
      id: 2,
      slug: "a",
      title: "A",
      difficulty: "Easy",
      tags: ["array", "dynamic-programming"],
    },
    b: {
      id: 9,
      slug: "b",
      title: "B",
      difficulty: "Hard",
      tags: ["array"],
    },
  };

  it("hydrates every curated entry into a full Problem and sorts by id", () => {
    const { problems } = buildContent(curated, fetched);
    expect(problems).toHaveLength(2);
    // Sorted by numeric id, not curated order.
    expect(problems.map((p) => p.id)).toEqual([2, 9]);
  });

  it("applies the primaryTopic override and leaves the rest of the shape intact", () => {
    const { problems } = buildContent(curated, fetched);
    const b = problems.find((p) => p.slug === "b");
    expect(b.primaryTopic).toBe("dp-fundamentals");
    expect(b).toMatchObject({
      id: 9,
      slug: "b",
      title: "B",
      difficulty: "Hard",
      topics: ["arrays-hashing"],
      url: "https://leetcode.com/problems/b/",
      hints: [],
      solution: null,
    });
  });

  it("throws when a curated slug has no hydrated metadata", () => {
    expect(() => buildContent(curated, { a: fetched.a })).toThrow(
      /missing hydrated metadata for b/,
    );
  });
});

describe("stampVersion", () => {
  it("is a stable date+hash of the body, insensitive to the version field itself", () => {
    const body = { topics, problems: [] };
    const v1 = stampVersion({ version: "ignored", ...body });
    const v2 = stampVersion({ version: "also-ignored", ...body });
    expect(v1).toBe(v2);
    expect(v1).toMatch(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/);
  });
});

describe("runImport (fixture mode)", () => {
  const outDir = () => mkdtempSync(join(tmpdir(), "lj-import-"));

  it("resolves every curated problem offline and writes a valid document", async () => {
    const curatedPath = join(ROOT, "content", "curated.json");
    // Drive the expected size from the curated file itself, so the test keeps
    // passing as the library grows (SPEC §5.1: the core grows per-topic over time).
    const curatedLen = JSON.parse(readFileSync(curatedPath, "utf8")).problems
      .length;
    const outPath = join(outDir(), "content.json");
    const doc = await runImport({
      fixture: true,
      curatedPath,
      outPath,
    });

    expect(doc.topics).toHaveLength(20);
    expect(doc.problems).toHaveLength(curatedLen);
    // Stable numeric ids (sourced from the API's questionFrontendId).
    for (const p of doc.problems) {
      expect(Number.isInteger(p.id) && p.id > 0).toBe(true);
      expect(p.primaryTopic).toBeTruthy();
    }
    expect(doc.version).toMatch(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/);

    const written = JSON.parse(readFileSync(outPath, "utf8"));
    expect(written).toEqual(doc);
  });

  it("fails loudly and leaves no output file when a fixture is missing", async () => {
    const dir = outDir();
    const curatedPath = join(dir, "curated.json");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      curatedPath,
      JSON.stringify({
        topics,
        problems: [{ slug: "this-slug-has-no-recorded-fixture" }],
      }),
    );
    const outPath = join(dir, "content.json");

    await expect(
      runImport({ fixture: true, curatedPath, outPath }),
    ).rejects.toThrow(/no recorded response/);
    expect(existsSync(outPath)).toBe(false);
  });
});

describe("TAG_TO_TOPIC sanity", () => {
  it("maps the alfa slugs the fixtures actually use onto known topics", () => {
    const used = [
      "array",
      "hash-table",
      "sliding-window",
      "dynamic-programming",
      "binary-search",
      "heap",
      "graph",
      "linked-list",
      "stack",
      "bit-manipulation",
    ];
    for (const tag of used) {
      expect(TAG_TO_TOPIC[tag]).toBeTruthy();
    }
  });
});
