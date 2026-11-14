/**
 * Settings (SPEC §7.5): export/import JSON, orphan cleanup, re-pace,
 * content version display, daily review cap.
 *
 * Layout is ordered by consequence: re-pace (re-plans the whole journey)
 * leads and carries the only accent; backup and review cap are quiet peers;
 * content is a read-only ruled footer. Feedback lands in the section whose
 * action produced it, not in one banner above everything.
 */
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { PlanInputs } from "../types";
import { exportJson, importConflictSummary, importJson } from "../lib/storage";
import { generatePlan } from "../lib/generator";
import { formatMonthYear, todayISO } from "../lib/dates";
import { HOURS_PER_WEEK_MAX, HOURS_PER_WEEK_MIN } from "../lib/constants";
import { useApp } from "../state/AppDataContext";

const LEVEL_LABELS = [
  "True beginner",
  "Solves Easies",
  "Some Mediums",
  "Comfortable with Mediums",
] as const;

/** The review cap the input advertises — enforced on save, not just hinted. */
const REVIEW_CAP_MAX = 50;

type Notice = { kind: "ok" | "error"; text: string };

/** Inline feedback for the section whose action produced it. The key
 *    restarts the entrance animation when the message changes. */
function NoticeLine({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <p
      key={notice.text}
      className={`form-message form-message--${notice.kind}`}
      aria-live="polite"
    >
      {notice.text}
    </p>
  );
}

/** Start · here (meter) · end — the journey as a line in time, echoing the
 *  map's traveled / you-are-here / ahead. */
function JourneyStatus() {
  const { data, content } = useApp();
  const plan = data!.plan;

  if (!plan)
    return (
      <p className="muted">
        No journey yet — <Link to="/">set your pace</Link> to start the trail.
      </p>
    );

  const total = content.problems.length;
  const solvedCount = Object.values(data!.progress).filter(
    (r) => r.state === "solved",
  ).length;
  const percent = total > 0 ? Math.min(1, solvedCount / total) : 0;

  return (
    <div
      className="status-strip status-strip--settings"
      aria-label="Where you stand"
    >
      <div className="stat">
        <span className="stat-value stat-value--date">
          {formatMonthYear(plan.createdAt)}
        </span>
        <span className="stat-label">since</span>
      </div>
      <div className="stat">
        <span className="stat-value">
          {solvedCount}
          <span className="denom">/{total}</span>
        </span>
        <span className="stat-label">solved</span>
        <div className="meter" aria-hidden="true">
          <i style={{ width: `${Math.round(percent * 100)}%` }} />
        </div>
      </div>
      <div className="stat">
        <span className="stat-value stat-value--date">
          {formatMonthYear(plan.projectedCompletion)}
        </span>
        <span className="stat-label">projected finish</span>
      </div>
    </div>
  );
}

export default function Settings() {
  const { data, content, repace, setDailyReviewCap, importData, cleanOrphans } =
    useApp();

  const [cap, setCap] = useState(data!.settings.dailyReviewCap);
  const [capNotice, setCapNotice] = useState<Notice | null>(null);
  const [backupNotice, setBackupNotice] = useState<Notice | null>(null);
  const [repaceNotice, setRepaceNotice] = useState<Notice | null>(null);
  const [contentNotice, setContentNotice] = useState<Notice | null>(null);

  const [hoursPerWeek, setHoursPerWeek] = useState(
    data!.plan?.inputs.hoursPerWeek ?? 5,
  );
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(
    data!.plan?.inputs.level ?? 0,
  );
  const [weakAreas, setWeakAreas] = useState<string[]>(
    data!.plan?.inputs.weakAreas ?? [],
  );
  const fileRef = useRef<HTMLInputElement>(null);

  const orphans = Object.entries(data!.progress).filter(
    ([id]) => !content.problems.some((p) => p.id === Number(id)),
  );

  // Live consequence of the inputs above: what re-pace will actually do. The
  // union makes "cannot preview" an explicit state — the line says why, in
  // warning amber, instead of silently showing a neutral sentence.
  const repacePreview = useMemo<
    | {
        invalid: string;
      }
    | { remaining: number; finish: string }
  >(() => {
    if (!Number.isFinite(hoursPerWeek) || hoursPerWeek === 0)
      return { invalid: "Enter a weekly pace to preview the new plan." };
    if (hoursPerWeek < HOURS_PER_WEEK_MIN || hoursPerWeek > HOURS_PER_WEEK_MAX)
      return {
        invalid: `Hours per week must be between ${HOURS_PER_WEEK_MIN} and ${HOURS_PER_WEEK_MAX}.`,
      };
    try {
      const result = generatePlan({ hoursPerWeek, level, weakAreas }, content, {
        repace: true,
        progress: data!.progress,
      });
      return {
        remaining: result.plan.order.length,
        finish: result.plan.projectedCompletion,
      };
    } catch {
      return { invalid: "Cannot preview — check your inputs." };
    }
  }, [hoursPerWeek, level, weakAreas, content, data]);

  const doExport = () => {
    const stamp = todayISO();
    const blob = new Blob([exportJson(data!)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `leet-journey-${stamp}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setBackupNotice({
      kind: "ok",
      text: `Exported leet-journey-${stamp}.json.`,
    });
  };

  const onImportFile = (file: File) => {
    void file.text().then((text) => {
      try {
        const incoming = importJson(text); // throws on schema violation (SPEC §9)
        const { added, changed } = importConflictSummary(data!, incoming);
        const ok =
          changed === 0 ||
          window.confirm(
            `Import would add ${added} problem(s) and change ${changed} existing record(s). Continue?`,
          );
        if (!ok) return;
        const error = importData(text);
        if (error === null) {
          // The imported data is now the truth — resync the form fields so
          // they stop advertising values the import just replaced.
          setCap(incoming.settings.dailyReviewCap);
          if (incoming.plan) {
            setHoursPerWeek(incoming.plan.inputs.hoursPerWeek);
            setLevel(incoming.plan.inputs.level);
            setWeakAreas(incoming.plan.inputs.weakAreas);
          }
        }
        setBackupNotice(
          error
            ? { kind: "error", text: `Import failed: ${error}` }
            : {
                kind: "ok",
                text: `Imported ${added} new, updated ${changed}.`,
              },
        );
      } catch (err) {
        setBackupNotice({
          kind: "error",
          text: `Import failed: ${err instanceof Error ? err.message : "invalid file"}`,
        });
      }
    });
  };

  const doRepace = () => {
    const inputs: PlanInputs = { hoursPerWeek, level, weakAreas };
    try {
      const result = repace(inputs);
      setRepaceNotice({
        kind: "ok",
        text:
          result.warnings.length > 0
            ? `Re-paced. ${result.warnings[0].kind}: new projection ${formatMonthYear(result.plan.projectedCompletion)}.`
            : `Re-paced — ${result.plan.order.length} problems remain, projected finish ${formatMonthYear(result.plan.projectedCompletion)}.`,
      });
    } catch (err) {
      setRepaceNotice({
        kind: "error",
        text: `Re-pace failed: ${err instanceof Error ? err.message : "invalid inputs"}`,
      });
    }
  };

  const doSaveCap = () => {
    // Clamp to the advertised range, then make the field show what was saved.
    const saved = Math.min(REVIEW_CAP_MAX, Math.max(0, Math.floor(cap)));
    setCap(saved);
    setDailyReviewCap(saved);
    setCapNotice({
      kind: "ok",
      text: `Saved — up to ${saved} reviews per day.`,
    });
  };

  return (
    <div className="settings">
      <h1>Settings</h1>
      <p className="settings-subhead">
        Steer the journey, back up your progress.
      </p>

      <JourneyStatus />

      <section className="panel panel--repace">
        <h2>Re-pace</h2>
        <p className="muted">
          Re-plans the pace over everything you haven't solved. Solved problems
          and notes stay put.
        </p>
        <label>
          Hours per week
          <input
            type="number"
            min={1}
            max={40}
            value={hoursPerWeek}
            onChange={(e) => setHoursPerWeek(Number(e.target.value))}
          />
        </label>
        <div className="chip-grid">
          {LEVEL_LABELS.map((label, tier) => (
            <label
              key={tier}
              className={`chip chip--toggle${level === tier ? " active" : ""}`}
            >
              <input
                type="radio"
                name="repace-level"
                checked={level === tier}
                onChange={() => setLevel(tier as 0 | 1 | 2 | 3)}
              />
              {label}
            </label>
          ))}
        </div>
        <p
          className={`repace-preview mono${"invalid" in repacePreview ? " warning" : ""}`}
        >
          {"invalid" in repacePreview
            ? repacePreview.invalid
            : repacePreview.remaining === 0
              ? "Everything is solved — the trail is complete."
              : `${repacePreview.remaining} problems re-sequenced · projected finish ${formatMonthYear(repacePreview.finish)}`}
        </p>
        <button className="primary" onClick={doRepace}>
          Re-pace your journey
        </button>
        <NoticeLine notice={repaceNotice} />
      </section>

      <div className="settings-duo">
        <section className="panel">
          <h2>Backup &amp; restore</h2>
          <p className="muted">
            Your progress lives in this browser. Export regularly — notes are
            irreplaceable.
          </p>
          <button className="primary" onClick={doExport}>
            Export JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) =>
              e.target.files?.[0] && onImportFile(e.target.files[0])
            }
          />
          <button onClick={() => fileRef.current?.click()}>Import JSON</button>
          <NoticeLine notice={backupNotice} />
        </section>

        <section className="panel">
          <h2>Daily review cap</h2>
          <label>
            Reviews per day
            <input
              id="review-cap"
              type="number"
              min={0}
              max={REVIEW_CAP_MAX}
              value={cap}
              aria-describedby="review-cap-hint"
              onChange={(e) => setCap(Number(e.target.value))}
            />
          </label>
          <p className="hint" id="review-cap-hint">
            Caps the daily review queue — default is 5.
          </p>
          <button className="primary" onClick={doSaveCap}>
            Save
          </button>
          <NoticeLine notice={capNotice} />
        </section>
      </div>

      <section className="settings-content" aria-label="Content">
        <p className="section-label">Content</p>
        <p>
          Content version <code>{data!.contentVersion}</code> —{" "}
          {content.problems.length} problems
        </p>
        {orphans.length > 0 && (
          <>
            <p className="muted">
              {orphans.length} orphan record{orphans.length === 1 ? "" : "s"} —
              progress for problems removed in a content refresh. Their notes
              stay until you clean up.
            </p>
            <button
              onClick={() =>
                setContentNotice({
                  kind: "ok",
                  text: `Removed ${cleanOrphans()} orphan record(s).`,
                })
              }
            >
              Clean up orphans
            </button>
          </>
        )}
        {/* Hoisted out of the conditional: cleanup empties the orphan block,
            and with it would take the confirmation. */}
        <NoticeLine notice={contentNotice} />
      </section>
    </div>
  );
}
