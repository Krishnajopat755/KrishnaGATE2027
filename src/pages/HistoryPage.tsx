import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Download,
  ExternalLink,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AttemptRecord } from '../types/gate';
import {
  createExportBundle,
  deleteAttempt,
  importExportBundle,
  loadAttempts,
} from '../utils/storage';
import { formatMarks } from '../utils/scoring';
import { formatDateTime, formatReadableDuration } from '../utils/assets';
import { ScoreTrendChart } from '../components/AnalyticsCharts';

export const HistoryPage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [attempts, setAttempts] = useState<AttemptRecord[]>([]);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setAttempts(loadAttempts());
  }, []);

  const handleDelete = (attemptId: string) => {
    const next = deleteAttempt(attemptId);
    setAttempts(next);
  };

  const handleExport = () => {
    const bundle = createExportBundle();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `gate-practice-backup-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatusMessage({
      kind: 'success',
      text: `Exported ${bundle.attempts.length} attempt(s) and ${bundle.bookmarks.length} bookmark(s).`,
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = importExportBundle(text, 'merge');
      setAttempts(loadAttempts());
      setStatusMessage({
        kind: 'success',
        text: `Imported backup cleanly. Total saved: ${result.attemptsCount} attempts, ${result.bookmarksCount} bookmarks.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to import JSON backup',
      });
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Attempt History &amp; Backup
          </h1>
          <p className="text-sm text-slate-500">
            Stored locally in browser <code>localStorage</code>. Export JSON regularly so clearing browser data never loses progress.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Export JSON
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Upload className="h-4 w-4" />
            Import JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>

      {statusMessage && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            statusMessage.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {attempts.length > 0 && <ScoreTrendChart attempts={attempts} />}

      {attempts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-sm">
          <BarChart3 className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No saved attempts yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Complete a practice test or import a previous JSON backup file.
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Browse Papers
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5 text-left">Date</th>
                  <th className="px-4 py-3.5 text-left">Paper &amp; Year</th>
                  <th className="px-4 py-3.5 text-right">Score</th>
                  <th className="px-4 py-3.5 text-right">Accuracy</th>
                  <th className="px-4 py-3.5 text-right">Time Taken</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {attempts.map((att) => (
                  <tr key={att.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      {formatDateTime(att.completedAt)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-700">
                        {att.paper} {att.year}
                        {att.setLabel ? ` (${att.setLabel})` : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900">
                      {att.hasAnswerKey !== false && att.summary.hasAnswerKey !== false
                        ? `${formatMarks(att.summary.totalScore)} / ${att.summary.maxMarks}`
                        : `Saved (${att.summary.attempted}/${att.summary.totalQuestions})`}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-600">
                      {att.hasAnswerKey !== false && att.summary.hasAnswerKey !== false
                        ? att.summary.attempted > 0
                          ? `${att.summary.accuracy.toFixed(1)}%`
                          : '0%'
                        : 'No Key'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs text-slate-600">
                      {formatReadableDuration(att.timeTakenSeconds)}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          to={`/results/${att.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Review
                        </Link>
                        <button
                          type="button"
                          onClick={() => navigate(`/test/${att.paperId}?fresh=1`)}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Retake
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(att.id)}
                          className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                          aria-label={`Delete attempt ${att.id}`}
                          title="Delete attempt"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
