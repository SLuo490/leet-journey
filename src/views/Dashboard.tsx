/**
 * The dashboard (SPEC §7.2): the route — a trail through all topics with a
 * "you are here" marker at the frontier (decision 12: the map is the heart of
 * the roadmap) — plus the status strip and the today view (next up + due
 * reviews). The pace-drift banner lives here too (SPEC §8.4).
 */
import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Problem, SolveQuality } from "../types";
import {
  nextUpId,
  paceDrift,
  qualitySplit,
  recomputeProjection,
  routeNodes,
} from "../lib/plan";
import { computeReviewQueue } from "../lib/review";
import { todayISO } from "../lib/dates";
import { useApp } from "../state/AppDataContext";
import RouteMap from "../components/RouteMap";

function ProblemLink({
  problem,
  suffix,
}: {
  problem: Problem;
  suffix?: string;
}) {
  return (
    <Link className="problem-row" to={`/problem/${problem.id}`}>
      <span className={`chip chip--${problem.difficulty.toLowerCase()}`}>
        <i className="dot" />
        {problem.difficulty}
      </span>
      <span className="problem-title">{problem.title}</span>
      {suffix && (
        <span
          className={`chip chip--${suffix === "resume" ? "in_progress" : suffix === "stuck" ? "stuck" : suffix}`}
        >
          <i className="dot" />
          {suffix}
        </span>
      )}
      <span className="problem-id">{problem.id}</span>
    </Link>
  );
}

const QUALITY_LABEL: Record<SolveQuality, string> = {
  clean: "clean",
  hints: "with hints",
  solution: "via solution",
};

function formatDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString("en", { month: "short", year: "numeric" });
}

export default function Dashboard() {
  const { data, content } = useApp();
  const navigate = useNavigate();
  const today = todayISO();

  const plan = data!.plan!;
  const queue = useMemo(
    () => computeReviewQueue(data!, content, { now: today }),
    [data, content, today],
  );
  const nextUp = plan ? nextUpId(plan, content, data!.progress) : null;
  const nodes = useMemo(
    () => routeNodes(content, data!.progress),
    [content, data],
  );
  const split = useMemo(() => qualitySplit(data!.progress), [data]);
  const projection = useMemo(
    () => recomputeProjection(plan, content, data!.progress, today),
    [plan, content, data, today],
  );
  const drifted = useMemo(
    () => paceDrift(plan, content, data!.progress),
    [plan, content, data],
  );

  const byId = new Map(content.problems.map((p) => [p.id, p]));
  const nextUpProblem = nextUp === null ? null : (byId.get(nextUp) ?? null);
  const solvedCount = Object.values(data!.progress).filter(
    (r) => r.state === "solved",
  ).length;
  const journeyComplete = nextUp === null && plan.order.length > 0;

  // "You are here" = the topic holding the frontier problem.
  const frontierIndex = nextUpProblem
    ? nodes.findIndex((n) => n.topicId === nextUpProblem.primaryTopic)
    : null;

  const total = plan.order.length;
  const percent = total > 0 ? Math.min(1, solvedCount / total) : 0;
  const qualityTotal = split.clean + split.hints + split.solution;

  return (
    <div className="dashboard">
      {drifted && !journeyComplete && (
        <div className="banner">
          <span>
            Your pace has slipped — you're now projected to finish{" "}
            {formatDate(projection.projectedCompletion)} (planned{" "}
            {formatDate(plan.projectedCompletion)}).
          </span>
          <button onClick={() => navigate("/settings")}>
            Re-pace your journey
          </button>
        </div>
      )}

      {journeyComplete && (
        <div className="banner complete">
          <span>
            Journey complete — all {plan.order.length} problems solved. Export
            your notes from Settings before moving on.
          </span>
        </div>
      )}

      <section className="hero" aria-label="Your route">
        <div className="hero-head">
          <h1>Your route</h1>
          <div className="legend" aria-hidden="true">
            <span>
              <i className="swatch-line" /> traveled
            </span>
            <span>
              <i className="swatch-dash" /> ahead
            </span>
            <span>
              <i className="swatch-here" /> you are here
            </span>
          </div>
        </div>

        <RouteMap
          nodes={nodes}
          frontierIndex={frontierIndex === -1 ? null : frontierIndex}
          complete={journeyComplete}
        />

        <div className="status-strip">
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
              {formatDate(projection.projectedCompletion)}
            </span>
            <span className="stat-label">projected finish</span>
          </div>

          <div className="stat stat--quality">
            {qualityTotal > 0 ? (
              <>
                <span className="stat-label" style={{ marginTop: 0 }}>
                  how you solved them
                </span>
                <div className="quality-bar" aria-hidden="true">
                  {(["clean", "hints", "solution"] as const).map((q) =>
                    split[q] > 0 ? (
                      <i
                        key={q}
                        className={`q-${q}`}
                        style={{ width: `${(split[q] / qualityTotal) * 100}%` }}
                      />
                    ) : null,
                  )}
                </div>
                <div className="quality-legend">
                  {(["clean", "hints", "solution"] as const).map((q) => (
                    <span key={q}>
                      <i className={`dot dot-${q}`} />
                      <span className="count">{split[q]}</span>{" "}
                      {QUALITY_LABEL[q]}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <span className="stat-label" style={{ marginTop: 0 }}>
                  how you solve them
                </span>
                <p
                  className="muted"
                  style={{ fontSize: 13.5, margin: "6px 0 0" }}
                >
                  The split appears as you solve — clean, with hints, or via the
                  solution.
                </p>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Today</h2>
          <span className="panel-date mono">
            {new Date().toLocaleDateString("en", {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </span>
        </div>

        {nextUpProblem && (
          <>
            <p className="section-label">Next up</p>
            <ProblemLink problem={nextUpProblem} />
          </>
        )}

        {queue.length > 0 && (
          <>
            <p className="section-label">Review queue ({queue.length})</p>
            {queue.map((item) => {
              const problem = byId.get(item.problemId);
              if (!problem) return null;
              const suffix =
                item.kind === "resume"
                  ? "resume"
                  : item.kind === "stuck"
                    ? "stuck"
                    : item.kind === "parked"
                      ? "parked"
                      : "review";
              return (
                <ProblemLink
                  key={`${item.problemId}-${item.kind}`}
                  problem={problem}
                  suffix={suffix}
                />
              );
            })}
          </>
        )}

        {!nextUpProblem && queue.length === 0 && (
          <p className="muted">Nothing due today. Enjoy the calm.</p>
        )}
      </section>
    </div>
  );
}
