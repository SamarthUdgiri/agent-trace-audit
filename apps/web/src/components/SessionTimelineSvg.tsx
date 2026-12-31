import type { AuditFinding, TimelineEntry } from "@agent-trace-audit/core";
import { useMemo, useState } from "react";
import { formatDurationMs, formatTokens } from "../lib/format.ts";

interface SessionTimelineSvgProps {
  timeline: TimelineEntry[];
  findings: AuditFinding[];
  selectedTurnIndex: number | null;
  onSelectTurn: (turnIndex: number) => void;
}

type BustTag = "TTL" | "PREFIX" | "COMPACT" | "MODEL";

const SVG_WIDTH = 960;
const PAD_LEFT = 54;
const PAD_RIGHT = 20;
const TOP_TRACK_TOP = 26;
const TOP_TRACK_HEIGHT = 128;
const TOP_TRACK_BOTTOM = TOP_TRACK_TOP + TOP_TRACK_HEIGHT;
const BOTTOM_TRACK_TOP = TOP_TRACK_BOTTOM + 22;
const BOTTOM_TRACK_HEIGHT = 54;
const SVG_HEIGHT = BOTTOM_TRACK_TOP + BOTTOM_TRACK_HEIGHT + 24;

function getBustTagsForTurn(
  entry: TimelineEntry,
  findingsByTurn: Map<number, AuditFinding[]>,
): BustTag[] {
  const tags: BustTag[] = [];
  if (entry.isCompaction) {
    tags.push("COMPACT");
  }
  const turnFindings = findingsByTurn.get(entry.turnIndex) ?? [];
  for (const finding of turnFindings) {
    if (finding.rule === "CACHE_BUST_TTL" && !tags.includes("TTL")) {
      tags.push("TTL");
    } else if (finding.rule === "CACHE_BUST_PREFIX" && !tags.includes("PREFIX")) {
      tags.push("PREFIX");
    } else if (finding.rule === "MODEL_SWITCH_BUST" && !tags.includes("MODEL")) {
      tags.push("MODEL");
    }
  }
  return tags;
}

export function SessionTimelineSvg({
  timeline,
  findings,
  selectedTurnIndex,
  onSelectTurn,
}: SessionTimelineSvgProps) {
  const [hoveredTurnIndex, setHoveredTurnIndex] = useState<number | null>(null);
  const [focusedTurnIndex, setFocusedTurnIndex] = useState<number | null>(null);

  const findingsByTurn = useMemo(() => {
    const map = new Map<number, AuditFinding[]>();
    for (const finding of findings) {
      const existing = map.get(finding.turnIndex);
      if (existing) {
        existing.push(finding);
      } else {
        map.set(finding.turnIndex, [finding]);
      }
    }
    return map;
  }, [findings]);

  const maxTokens = useMemo(() => {
    let max = 0;
    for (const entry of timeline) {
      const sum = entry.uncachedInput + entry.cacheWrite + entry.cacheRead;
      if (sum > max) {
        max = sum;
      }
    }
    return max > 0 ? max : 1;
  }, [timeline]);

  const activeTurnIndex = hoveredTurnIndex ?? focusedTurnIndex ?? selectedTurnIndex;
  const activeEntry = useMemo(
    () => timeline.find((t) => t.turnIndex === activeTurnIndex) ?? null,
    [timeline, activeTurnIndex],
  );

  const plotWidth = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
  const count = Math.max(timeline.length, 1);
  const slotWidth = plotWidth / count;
  const barWidth = Math.max(6, Math.min(36, slotWidth * 0.64));

  const yTicks = [0, 0.5, 1];

  return (
    <section
      aria-label="Session token and verification timeline"
      className="rounded border border-slate-200 bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Dual-Track Session Timeline</h2>
          <p className="text-xs text-slate-500">
            Top: per-turn token composition &amp; cache busts · Bottom: edits, checks &amp; claims
            (click any turn to inspect)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
            Cache Read
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
            Cache Write
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-xs bg-slate-700" />
            Uncached
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-blue-600" />
            Edit
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-700">✓ Pass</span>
          <span className="inline-flex items-center gap-1 text-rose-700">✕ Fail</span>
          <span className="inline-flex items-center gap-1 text-sky-700">◆ Unknown</span>
          <span className="inline-flex items-center gap-1 text-amber-700">⚑ Claim</span>
        </div>
      </div>

      {/* Synchronized hover/selection readout */}
      <div className="mt-2.5 flex min-h-7 flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-1.5 font-mono text-xs tabular-nums text-slate-700">
        {activeEntry ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-slate-900">Turn #{activeEntry.turnIndex}</span>
              {activeEntry.model && <span className="text-slate-600">{activeEntry.model}</span>}
              {activeEntry.gapMs !== undefined && (
                <span className="text-slate-500">gap {formatDurationMs(activeEntry.gapMs)}</span>
              )}
              <span>read {formatTokens(activeEntry.cacheRead)}</span>
              <span>write {formatTokens(activeEntry.cacheWrite)}</span>
              <span>uncached {formatTokens(activeEntry.uncachedInput)}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              {activeEntry.editPaths.length > 0 && (
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">
                  {activeEntry.editPaths.length} edit{activeEntry.editPaths.length === 1 ? "" : "s"}
                </span>
              )}
              {activeEntry.verifications.length > 0 && (
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-800">
                  {activeEntry.verifications.length} check
                  {activeEntry.verifications.length === 1 ? "" : "s"}
                </span>
              )}
              {activeEntry.claimCategories.length > 0 && (
                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">
                  claims: {activeEntry.claimCategories.join(", ")}
                </span>
              )}
            </div>
          </>
        ) : (
          <span className="text-slate-500">
            Hover or click any turn column to inspect normalized tokens and tool evidence.
          </span>
        )}
      </div>

      {timeline.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No turns recorded in this trace.
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <svg
            data-testid="session-timeline-svg"
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            className="h-auto w-full min-w-[640px] select-none"
            role="img"
            aria-label="Dual-track session timeline showing token cache usage and verification events per turn"
            onMouseLeave={() => setHoveredTurnIndex(null)}
          >
            {/* Horizontal grid lines for top track */}
            {yTicks.map((ratio) => {
              const y = TOP_TRACK_BOTTOM - ratio * TOP_TRACK_HEIGHT;
              return (
                <g key={ratio}>
                  <line
                    x1={PAD_LEFT}
                    x2={SVG_WIDTH - PAD_RIGHT}
                    y1={y}
                    y2={y}
                    stroke={ratio === 0 ? "#cbd5e1" : "#e2e8f0"}
                    strokeDasharray={ratio === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={PAD_LEFT - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-400 font-mono text-[10px]"
                  >
                    {formatTokens(Math.round(maxTokens * ratio))}
                  </text>
                </g>
              );
            })}

            {/* Track separator & bottom track baseline */}
            <line
              x1={PAD_LEFT}
              x2={SVG_WIDTH - PAD_RIGHT}
              y1={BOTTOM_TRACK_TOP + BOTTOM_TRACK_HEIGHT / 2}
              y2={BOTTOM_TRACK_TOP + BOTTOM_TRACK_HEIGHT / 2}
              stroke="#e2e8f0"
            />
            <text
              x={PAD_LEFT - 8}
              y={BOTTOM_TRACK_TOP + BOTTOM_TRACK_HEIGHT / 2 + 3}
              textAnchor="end"
              className="fill-slate-400 font-mono text-[10px]"
            >
              Events
            </text>

            {/* Per-turn columns */}
            {timeline.map((entry, idx) => {
              const slotX = PAD_LEFT + idx * slotWidth;
              const centerX = slotX + slotWidth / 2;
              const barX = centerX - barWidth / 2;

              const readH = (entry.cacheRead / maxTokens) * TOP_TRACK_HEIGHT;
              const writeH = (entry.cacheWrite / maxTokens) * TOP_TRACK_HEIGHT;
              const uncachedH = (entry.uncachedInput / maxTokens) * TOP_TRACK_HEIGHT;

              const readY = TOP_TRACK_BOTTOM - readH;
              const writeY = readY - writeH;
              const uncachedY = writeY - uncachedH;

              const bustTags = getBustTagsForTurn(entry, findingsByTurn);
              const isSelected = selectedTurnIndex === entry.turnIndex;
              const isHovered = hoveredTurnIndex === entry.turnIndex;
              const isFocused = focusedTurnIndex === entry.turnIndex;

              const hasEdit = entry.editPaths.length > 0;
              const hasPass = entry.verifications.some((v) => v.status === "pass");
              const hasFail = entry.verifications.some((v) => v.status === "fail");
              const hasUnknown = entry.verifications.some((v) => v.status === "unknown");
              const hasClaim = entry.claimCategories.length > 0;

              const showTurnLabel =
                timeline.length <= 24 || idx % Math.ceil(timeline.length / 20) === 0;

              return (
                <g
                  key={entry.turnIndex}
                  data-testid={`timeline-turn-${entry.turnIndex}`}
                  className="cursor-pointer focus:outline-none focus-visible:outline-2 focus-visible:outline-slate-900"
                  onMouseEnter={() => setHoveredTurnIndex(entry.turnIndex)}
                  onFocus={() => setFocusedTurnIndex(entry.turnIndex)}
                  onBlur={() =>
                    setFocusedTurnIndex((curr) => (curr === entry.turnIndex ? null : curr))
                  }
                  onClick={() => onSelectTurn(entry.turnIndex)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Select turn ${entry.turnIndex}`}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectTurn(entry.turnIndex);
                    }
                  }}
                >
                  {/* Full-height hit area + highlight */}
                  <rect
                    x={slotX}
                    y={TOP_TRACK_TOP - 16}
                    width={slotWidth}
                    height={SVG_HEIGHT - TOP_TRACK_TOP + 8}
                    fill={
                      isSelected
                        ? "rgba(15, 23, 42, 0.08)"
                        : isHovered || isFocused
                          ? "rgba(15, 23, 42, 0.04)"
                          : "transparent"
                    }
                    stroke={isFocused ? "#0f172a" : isSelected ? "#334155" : "none"}
                    strokeWidth={isFocused ? 2 : isSelected ? 1 : 0}
                    rx={3}
                  />

                  {/* Cache bust vertical marker */}
                  {bustTags.length > 0 && (
                    <g>
                      <line
                        x1={centerX}
                        x2={centerX}
                        y1={TOP_TRACK_TOP - 4}
                        y2={TOP_TRACK_BOTTOM}
                        stroke="#d97706"
                        strokeWidth={1.5}
                        strokeDasharray="3 2"
                      />
                      <rect
                        x={centerX - 20}
                        y={4}
                        width={40}
                        height={14}
                        rx={2}
                        fill="#fef3c7"
                        stroke="#f59e0b"
                        strokeWidth={0.75}
                      />
                      <text
                        x={centerX}
                        y={14}
                        textAnchor="middle"
                        className="fill-amber-900 font-mono text-[8.5px] font-semibold"
                      >
                        {bustTags[0]}
                      </text>
                    </g>
                  )}

                  {/* Stacked bars: cacheRead (bottom), cacheWrite (middle), uncachedInput (top) */}
                  {readH > 0 && (
                    <rect
                      x={barX}
                      y={readY}
                      width={barWidth}
                      height={Math.max(1, readH)}
                      fill="#10b981"
                      rx={1}
                    />
                  )}
                  {writeH > 0 && (
                    <rect
                      x={barX}
                      y={writeY}
                      width={barWidth}
                      height={Math.max(1, writeH)}
                      fill="#f59e0b"
                      rx={1}
                    />
                  )}
                  {uncachedH > 0 && (
                    <rect
                      x={barX}
                      y={uncachedY}
                      width={barWidth}
                      height={Math.max(1, uncachedH)}
                      fill="#334155"
                      rx={1}
                    />
                  )}

                  {/* Bottom track event markers */}
                  {hasEdit && (
                    <circle
                      cx={centerX}
                      cy={BOTTOM_TRACK_TOP + 12}
                      r={4}
                      fill="#2563eb"
                      stroke="#ffffff"
                      strokeWidth={1}
                    />
                  )}

                  {hasPass && (
                    <path
                      d={`M ${centerX - 4} ${BOTTOM_TRACK_TOP + 27} l 2.8 2.8 l 5.2 -5.8`}
                      fill="none"
                      stroke="#059669"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {hasFail && (
                    <g stroke="#e11d48" strokeWidth={2} strokeLinecap="round">
                      <line
                        x1={centerX - 3.5}
                        y1={BOTTOM_TRACK_TOP + 23.5}
                        x2={centerX + 3.5}
                        y2={BOTTOM_TRACK_TOP + 30.5}
                      />
                      <line
                        x1={centerX + 3.5}
                        y1={BOTTOM_TRACK_TOP + 23.5}
                        x2={centerX - 3.5}
                        y2={BOTTOM_TRACK_TOP + 30.5}
                      />
                    </g>
                  )}

                  {hasUnknown && !hasPass && !hasFail && (
                    <polygon
                      points={`${centerX},${BOTTOM_TRACK_TOP + 22} ${centerX + 4.5},${BOTTOM_TRACK_TOP + 27} ${centerX},${BOTTOM_TRACK_TOP + 32} ${centerX - 4.5},${BOTTOM_TRACK_TOP + 27}`}
                      fill="#0284c7"
                    />
                  )}

                  {hasClaim && (
                    <g transform={`translate(${centerX - 3}, ${BOTTOM_TRACK_TOP + 37})`}>
                      <line x1={0} y1={0} x2={0} y2={10} stroke="#b45309" strokeWidth={1.5} />
                      <polygon points="0,0 7,3 0,6" fill="#d97706" />
                    </g>
                  )}

                  {/* X-axis turn index */}
                  {showTurnLabel && (
                    <text
                      x={centerX}
                      y={SVG_HEIGHT - 6}
                      textAnchor="middle"
                      className={`font-mono text-[10px] ${
                        isSelected ? "fill-slate-900 font-semibold" : "fill-slate-400"
                      }`}
                    >
                      T{entry.turnIndex}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}
