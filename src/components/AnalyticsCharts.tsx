import React from 'react';
import type { AttemptRecord, BreakdownRow } from '../types/gate';
import { formatMarks } from '../utils/scoring';

interface BreakdownBarChartProps {
  title: string;
  rows: BreakdownRow[];
  hasAnswerKey?: boolean;
}

export const BreakdownBarChart: React.FC<BreakdownBarChartProps> = ({
  title,
  rows,
  hasAnswerKey = true,
}) => {
  if (rows.length === 0) return null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          {hasAnswerKey ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                Correct
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
                Wrong
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                Skipped
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" />
                Saved
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                Skipped
              </span>
            </>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {rows.map((row) => {
          const total = Math.max(row.questions, 1);
          const correctPct = (row.correct / total) * 100;
          const wrongPct = (row.wrong / total) * 100;
          const attemptedPct = (row.attempted / total) * 100;
          const skippedPct = (row.skipped / total) * 100;

          return (
            <div key={row.name} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-slate-800" title={row.name}>
                  {row.name}
                </span>
                {hasAnswerKey ? (
                  <span className="shrink-0 font-mono text-slate-600">
                    {row.correct}/{row.questions} · {row.accuracy.toFixed(0)}% acc ·{' '}
                    <span className="text-rose-600">
                      -{formatMarks(row.marksLostToNegative)} neg
                    </span>
                  </span>
                ) : (
                  <span className="shrink-0 font-mono text-slate-600">
                    {row.attempted}/{row.questions} saved
                  </span>
                )}
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                {hasAnswerKey ? (
                  <>
                    {row.correct > 0 && (
                      <div
                        className="bg-emerald-500 transition-all"
                        style={{ width: `${correctPct}%` }}
                        title={`Correct: ${row.correct}`}
                      />
                    )}
                    {row.wrong > 0 && (
                      <div
                        className="bg-rose-500 transition-all"
                        style={{ width: `${wrongPct}%` }}
                        title={`Wrong: ${row.wrong}`}
                      />
                    )}
                  </>
                ) : (
                  row.attempted > 0 && (
                    <div
                      className="bg-sky-500 transition-all"
                      style={{ width: `${attemptedPct}%` }}
                      title={`Saved: ${row.attempted}`}
                    />
                  )
                )}
                {row.skipped > 0 && (
                  <div
                    className="bg-slate-300 transition-all"
                    style={{ width: `${skippedPct}%` }}
                    title={`Skipped: ${row.skipped}`}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface ScoreTrendChartProps {
  attempts: AttemptRecord[];
}

export const ScoreTrendChart: React.FC<ScoreTrendChartProps> = ({ attempts }) => {
  const scored = attempts.filter((a) => a.hasAnswerKey !== false && a.summary.hasAnswerKey !== false);
  if (scored.length === 0) return null;

  // Plot chronologically left-to-right
  const ordered = [...scored].reverse();
  const width = 680;
  const height = 220;
  const padLeft = 42;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 38;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  const pctPoints = ordered.map((a, idx) => {
    const pct =
      a.summary.maxMarks > 0
        ? Math.max(0, Math.min(100, (a.summary.totalScore / a.summary.maxMarks) * 100))
        : 0;
    const x =
      ordered.length === 1
        ? padLeft + plotWidth / 2
        : padLeft + (idx / (ordered.length - 1)) * plotWidth;
    const y = padTop + ((100 - pct) / 100) * plotHeight;
    return { attempt: a, pct, x, y };
  });

  const polylinePoints = pctPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const yTicks = [0, 25, 50, 75, 100];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Score Trend (% of Paper Marks)</h3>
          <p className="text-xs text-slate-500">
            Chronological performance across graded attempts ({ordered.length})
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-56 w-full min-w-[460px]"
          role="img"
          aria-label="Attempt score trend chart"
        >
          {yTicks.map((tick) => {
            const y = padTop + ((100 - tick) / 100) * plotHeight;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray="3 3"
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="#64748b"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {pctPoints.length > 1 && (
            <polyline
              fill="none"
              stroke="#4f46e5"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
            />
          )}

          {pctPoints.map((pt, idx) => (
            <g key={pt.attempt.id}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r="5"
                fill="#4f46e5"
                stroke="#ffffff"
                strokeWidth="2"
              >
                <title>
                  {`${pt.attempt.paper} ${pt.attempt.year}: ${formatMarks(
                    pt.attempt.summary.totalScore,
                  )}/${pt.attempt.summary.maxMarks} (${pt.pct.toFixed(1)}%)`}
                </title>
              </circle>
              <text
                x={pt.x}
                y={pt.y - 10}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill="#1e293b"
              >
                {pt.pct.toFixed(0)}%
              </text>
              <text
                x={pt.x}
                y={height - 14}
                textAnchor="middle"
                fontSize="10"
                fill="#64748b"
              >
                {`${pt.attempt.paper}-${String(pt.attempt.year).slice(-2)} #${idx + 1}`}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
};
