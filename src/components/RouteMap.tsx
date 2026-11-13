/**
 * The route — the heart of the roadmap (SPEC decision 12). A serpentine trail
 * through the topics in pedagogical order: traveled solid, ahead dashed, a
 * pulsing "you are here" marker at the frontier, and a destination flag.
 *
 * Each waypoint links to its topic view; on narrow screens the map pans
 * horizontally (like a real map) and centers on the frontier.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { RouteNode } from "../lib/plan";

const W = 880;
const H = 216;
const MX = 36; // horizontal margin
const PAD_Y = 56; // vertical room for labels

interface Pt {
  x: number;
  y: number;
}

function layoutPoints(count: number): Pt[] {
  const rows = Math.max(1, Math.ceil(count / 10));
  const perRow = Math.ceil(count / rows);
  const dx = (W - 2 * MX) / Math.max(1, perRow - 1);
  const rowY = (r: number) =>
    rows === 1 ? H / 2 : PAD_Y + r * ((H - 2 * PAD_Y) / (rows - 1));
  return Array.from({ length: count }, (_, i) => {
    const r = Math.floor(i / perRow);
    const pos = i % perRow;
    // Serpentine: even rows run left→right, odd rows right→left.
    const p = r % 2 === 0 ? pos : perRow - 1 - pos;
    // A gentle meander so the trail reads as a path, not a grid.
    return { x: MX + p * dx, y: rowY(r) + Math.sin(i * 1.7 + r * 0.9) * 7 };
  });
}

/** A smooth trail through the points (S-curves between consecutive waypoints). */
function pathThrough(pts: Pt[]): string {
  if (pts.length === 0) return "";
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    const mx = ((p.x + q.x) / 2).toFixed(1);
    d += ` C ${mx} ${p.y.toFixed(1)}, ${mx} ${q.y.toFixed(1)}, ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
  }
  return d;
}

/** Wrap a topic name into up to `maxLines` short lines for the map labels. */
function wrapLabel(name: string, max = 14, maxLines = 3): string[] {
  const words = name.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > max && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

interface RouteMapProps {
  nodes: RouteNode[]; // in display order (pedagogical, or promoted for onboarding)
  frontierIndex?: number | null; // "you are here" — the topic holding next-up
  complete?: boolean; // journey finished: whole trail drawn, flag raised
  compact?: boolean; // scale to fit the container (onboarding preview) instead of panning
}

export default function RouteMap({
  nodes,
  frontierIndex = null,
  complete = false,
  compact = false,
}: RouteMapProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const traveledRef = useRef<SVGPathElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [length, setLength] = useState(0);

  const pts = useMemo(() => layoutPoints(nodes.length), [nodes.length]);
  const fullPath = useMemo(() => pathThrough(pts), [pts]);
  // Traveled = up to and including the frontier (or the whole trail when done).
  const traveledPath = useMemo(() => {
    const upTo = complete
      ? nodes.length
      : frontierIndex === null
        ? 0
        : frontierIndex + 1;
    const slice = pts.slice(0, upTo);
    return slice.length >= 2 ? pathThrough(slice) : "";
  }, [pts, frontierIndex, complete, nodes.length]);

  // Re-measure whenever the traveled geometry changes, then let it draw in.
  useEffect(() => {
    setDrawn(false);
    const path = traveledRef.current;
    if (path && traveledPath) setLength(path.getTotalLength());
  }, [traveledPath]);

  useEffect(() => {
    if (!length) return;
    const raf = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(raf);
  }, [length]);

  // On narrow screens the map pans — keep "you are here" in view, both on
  // mount and when the container resizes (orientation change, window drag).
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || frontierIndex === null) return;
    const center = () => {
      if (wrap.scrollWidth <= wrap.clientWidth + 1) return;
      const node = wrap.querySelector<SVGAElement>(".route-node--frontier");
      node?.scrollIntoView({ inline: "center", block: "nearest" });
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [frontierIndex]);

  const end = pts[pts.length - 1];
  const endRowUp = Math.floor((nodes.length - 1) / 10) % 2 === 0; // label side of the last row

  return (
    <div className="route-wrap" ref={wrapRef}>
      <svg
        className={`route${compact ? " route--compact" : ""}`}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="The route through all topics"
      >
        <path className="route-planned" d={fullPath} />
        {traveledPath && (
          <path
            ref={traveledRef}
            className="route-traveled"
            d={traveledPath}
            style={{
              strokeDasharray: length || undefined,
              strokeDashoffset: length ? (drawn ? 0 : length) : undefined,
            }}
          />
        )}

        {nodes.map((node, i) => {
          const p = pts[i];
          const isFrontier = i === frontierIndex;
          const rowUp = Math.floor(i / 10) % 2 === 0; // top rows label above, bottom below
          const lines = wrapLabel(node.name);
          const lineH = 12;
          const firstY = rowUp
            ? p.y - 24 - (lines.length - 1) * lineH
            : p.y + 20;
          return (
            <Link
              key={node.topicId}
              to={`/topic/${node.topicId}`}
              className={`route-node state-${node.state}${isFrontier ? " route-node--frontier" : ""}`}
              aria-label={`${node.name}: ${node.solved} of ${node.total} solved`}
            >
              <title>{`${node.name} — ${node.solved}/${node.total} solved`}</title>
              <circle
                className="node-hit"
                cx={p.x}
                cy={p.y}
                r={17}
                fill="transparent"
              />
              {isFrontier && (
                <circle className="route-halo" cx={p.x} cy={p.y} r={8} />
              )}
              <circle
                className="node-circle"
                cx={p.x}
                cy={p.y}
                r={isFrontier ? 6 : node.state === "complete" ? 5.5 : 4.5}
              />
              {node.state === "in-flight" && (
                <circle className="node-core" cx={p.x} cy={p.y} r={2.5} />
              )}
              <text
                className="route-label"
                x={p.x}
                y={firstY}
                textAnchor="middle"
              >
                {lines.map((line, j) => (
                  <tspan key={j} x={p.x} dy={j === 0 ? 0 : lineH}>
                    {line}
                  </tspan>
                ))}
                {isFrontier && (
                  <tspan className="here" x={p.x} dy={lineH}>
                    you are here
                  </tspan>
                )}
              </text>
            </Link>
          );
        })}

        {/* Destination flag at the end of the trail. */}
        {end && (
          <g className={`route-flag${complete ? " complete" : ""}`}>
            <title>{complete ? "Journey complete" : "Finish"}</title>
            <line
              x1={end.x}
              y1={end.y + (endRowUp ? 8 : -8)}
              x2={end.x}
              y2={end.y + (endRowUp ? 26 : -26)}
              strokeWidth={1.5}
            />
            <path
              className="pennant"
              d={`M ${end.x} ${end.y + (endRowUp ? 26 : -26)} h 10 l -4 4 l 4 4 h -10 z`}
            />
          </g>
        )}
      </svg>
    </div>
  );
}
