import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  Bookmark,
  CheckCircle2,
  Clock,
  Filter,
  Flag,
  HelpCircle,
  KeyRound,
  RotateCcw,
  Save,
  XCircle,
} from 'lucide-react';
import type { AttemptRecord, BreakdownRow, PaperData, Question } from '../types/gate';
import { fetchPaperData } from '../utils/papers';
import { formatAnswerKeyDisplay, formatMarks } from '../utils/scoring';
import { loadAttempts, loadBookmarks, toggleBookmark } from '../utils/storage';
import {
  formatDateTime,
  formatPaperHeading,
  formatReadableDuration,
  resolveDataUrl,
} from '../utils/assets';
import { MathText } from '../components/MathText';
import { BreakdownBarChart } from '../components/AnalyticsCharts';

type ReviewStatusFilter = 'issues' | 'wrong' | 'skipped' | 'marked' | 'saved' | 'all';

const BreakdownTable: React.FC<{
  title: string;
  labelHeader: string;
  rows: BreakdownRow[];
  hasAnswerKey: boolean;
}> = ({ title, labelHeader, rows, hasAnswerKey }) => (
  <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="border-b border-slate-200 px-5 py-4">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
    </div>
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-4 py-3 text-left">{labelHeader}</th>
            <th className="px-3 py-3 text-right">Qs</th>
            {hasAnswerKey ? (
              <>
                <th className="px-3 py-3 text-right">Correct</th>
                <th className="px-3 py-3 text-right">Wrong</th>
                <th className="px-3 py-3 text-right">Skipped</th>
                <th className="px-3 py-3 text-right">Accuracy</th>
                <th className="px-3 py-3 text-right">Neg. Lost</th>
                <th className="px-4 py-3 text-right">Score</th>
              </>
            ) : (
              <>
                <th className="px-3 py-3 text-right">Saved</th>
                <th className="px-3 py-3 text-right">Skipped</th>
                <th className="px-4 py-3 text-right">Max Marks</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">
          {rows.map((row) => (
            <tr key={row.name} className="hover:bg-slate-50/70">
              <td className="px-4 py-3 font-medium text-slate-900">{row.name}</td>
              <td className="px-3 py-3 text-right font-mono text-slate-600">{row.questions}</td>
              {hasAnswerKey ? (
                <>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-emerald-700">
                    {row.correct}
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-rose-600">
                    {row.wrong}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-500">{row.skipped}</td>
                  <td className="px-3 py-3 text-right font-mono text-slate-700">
                    {row.attempted > 0 ? `${row.accuracy.toFixed(1)}%` : '—'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-rose-600">
                    {row.marksLostToNegative > 0 ? `-${formatMarks(row.marksLostToNegative)}` : '0'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                    {formatMarks(row.marksObtained)} / {row.maxMarks}
                  </td>
                </>
              ) : (
                <>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-sky-700">
                    {row.attempted}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-500">{row.skipped}</td>
                  <td className="px-4 py-3 text-right font-mono text-slate-700">{row.maxMarks}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

export const ResultsPage: React.FC = () => {
  const { attemptId = '' } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();

  const [attempt, setAttempt] = useState<AttemptRecord | null>(null);
  const [paper, setPaper] = useState<PaperData | null>(null);
  const [breakdownTab, setBreakdownTab] = useState<'subject' | 'topic'>('subject');
  const [reviewFilter, setReviewFilter] = useState<ReviewStatusFilter>('issues');
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [showImageMap, setShowImageMap] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setBookmarkedIds(new Set(loadBookmarks().map((b) => b.questionId)));
    const found = loadAttempts().find((a) => a.id === attemptId) ?? null;
    setAttempt(found);
    if (found && (found.hasAnswerKey === false || found.summary.hasAnswerKey === false)) {
      setReviewFilter('all');
    }
    if (!found) {
      setLoading(false);
      return;
    }
    fetchPaperData(found.paperId)
      .then((loaded) => setPaper(loaded))
      .catch(() => setPaper(null))
      .finally(() => setLoading(false));
  }, [attemptId]);

  const hasAnswerKey = Boolean(
    attempt && attempt.hasAnswerKey !== false && attempt.summary.hasAnswerKey !== false,
  );

  const allSubjects = useMemo(() => {
    if (!paper) return [];
    return Array.from(new Set(paper.questions.map((q) => q.subject))).sort();
  }, [paper]);

  const filteredReviewQuestions = useMemo(() => {
    if (!paper || !attempt) return [];
    return paper.questions.filter((q) => {
      if (subjectFilter !== 'ALL' && q.subject !== subjectFilter) return false;
      const resp = attempt.responses[q.id];
      const isChecked = Boolean(resp?.checked);
      const isMarked = Boolean(resp?.markedForReview);
      const isSkipped = !isChecked;

      if (!hasAnswerKey) {
        if (reviewFilter === 'saved') return isChecked;
        if (reviewFilter === 'skipped') return isSkipped;
        if (reviewFilter === 'marked') return isMarked;
        return true;
      }

      const isCorrect = Boolean(resp?.isCorrect);
      const isWrong = isChecked && !isCorrect;
      if (reviewFilter === 'wrong') return isWrong;
      if (reviewFilter === 'skipped') return isSkipped;
      if (reviewFilter === 'marked') return isMarked;
      if (reviewFilter === 'issues') return isWrong || isSkipped || isMarked;
      return true;
    });
  }, [paper, attempt, reviewFilter, subjectFilter, hasAnswerKey]);

  const handleToggleBookmark = (question: Question) => {
    if (!paper) return;
    const { bookmarks } = toggleBookmark(question, {
      id: paper.id,
      paper: paper.paper,
      year: paper.year,
    });
    setBookmarkedIds(new Set(bookmarks.map((b) => b.questionId)));
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-16 text-center text-sm text-slate-500">
        Loading attempt analytics...
      </div>
    );
  }

  if (!attempt) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Attempt not found</h2>
          <p className="mt-1 text-sm text-slate-500">
            This attempt may have been deleted or cleared from localStorage.
          </p>
          <Link
            to="/history"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Go to Attempt History
          </Link>
        </div>
      </div>
    );
  }

  const { summary } = attempt;
  const activeRows =
    breakdownTab === 'subject' ? summary.subjectBreakdown : summary.topicBreakdown;

  const formatUserAnswer = (q: Question): string => {
    const resp = attempt.responses[q.id];
    if (!resp?.checked) return 'Skipped';
    if (q.type === 'NAT') return resp.natValue || '—';
    return resp.selectedOptions.length > 0 ? resp.selectedOptions.join(', ') : '—';
  };

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link
            to="/history"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Attempts
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            {formatPaperHeading(attempt.paper, attempt.year, attempt.setLabel)} —{' '}
            {hasAnswerKey ? 'Result Analysis' : 'Practice Summary'}
          </h1>
          <p className="text-sm text-slate-500">
            Completed {formatDateTime(attempt.completedAt)} ·{' '}
            {attempt.autoSubmitted ? 'Auto-submitted at 00:00:00' : 'Submitted manually'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate(`/test/${attempt.paperId}?fresh=1`)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700"
          >
            <RotateCcw className="h-4 w-4" />
            Retake Paper
          </button>
        </div>
      </div>

      {!hasAnswerKey && (
        <div className="flex items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-5 py-3.5 text-sm text-sky-900">
          <KeyRound className="h-5 w-5 shrink-0 text-sky-600" />
          <span>
            <strong>No Official Answer Key:</strong> This paper was completed in save-only mode, so your saved answers are recorded below without correct/wrong evaluation.
          </span>
        </div>
      )}

      {/* Top KPI Cards */}
      {hasAnswerKey ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-600 p-5 text-white shadow-sm lg:col-span-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-100">
              <Award className="h-4 w-4" />
              Total Score
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-bold">{formatMarks(summary.totalScore)}</span>
              <span className="text-sm text-indigo-200">/ {summary.maxMarks}</span>
            </div>
            <div className="mt-2 text-xs text-indigo-100">
              Lost to negative marking: -{formatMarks(summary.negativeMarksLost)}
              {summary.mtaMarksAwarded > 0 && ` · Includes +${summary.mtaMarksAwarded} MTA marks`}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium text-slate-500">Accuracy</div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {summary.attempted > 0 ? `${summary.accuracy.toFixed(1)}%` : '0%'}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {summary.attempted} of {summary.totalQuestions} attempted
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium text-emerald-700">Correct</div>
            <div className="mt-2 text-2xl font-bold text-emerald-700">{summary.correct}</div>
            <div className="mt-1 text-xs text-slate-500">Wrong: {summary.wrong}</div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium text-slate-500">Skipped</div>
            <div className="mt-2 text-2xl font-bold text-slate-800">{summary.skipped}</div>
            <div className="mt-1 text-xs text-slate-500">No penalty on skip</div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-1 text-xs font-medium text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              Time Taken
            </div>
            <div className="mt-2 text-xl font-bold text-slate-900">
              {formatReadableDuration(attempt.timeTakenSeconds)}
            </div>
            <div className="mt-1 text-xs text-slate-500">Out of 3h limit</div>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-sky-200 bg-sky-600 p-5 text-white shadow-sm">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-100">
              <Save className="h-4 w-4" />
              Saved Answers
            </div>
            <div className="mt-2 text-3xl font-bold">
              {summary.attempted} / {summary.totalQuestions}
            </div>
            <div className="mt-1 text-xs text-sky-100">No right/wrong grading</div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium text-slate-500">Skipped</div>
            <div className="mt-2 text-2xl font-bold text-slate-800">{summary.skipped}</div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium text-slate-500">Paper Total Marks</div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{summary.maxMarks}</div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-1 text-xs font-medium text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              Time Taken
            </div>
            <div className="mt-2 text-xl font-bold text-slate-900">
              {formatReadableDuration(attempt.timeTakenSeconds)}
            </div>
          </div>
        </div>
      )}

      {/* Section-wise GA vs Core Score Cards */}
      <section className="grid gap-4 sm:grid-cols-2">
        {summary.sectionScores.map((sec) => (
          <div
            key={sec.section}
            className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div>
              <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                Section {sec.section}
              </span>
              {hasAnswerKey ? (
                <>
                  <div className="mt-2 text-sm text-slate-600">
                    {sec.correct} correct · {sec.wrong} wrong · {sec.skipped} skipped
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Accuracy: {sec.attempted > 0 ? `${sec.accuracy.toFixed(1)}%` : '0%'}
                  </div>
                </>
              ) : (
                <div className="mt-2 text-sm text-slate-600">
                  {sec.attempted} saved · {sec.skipped} skipped
                </div>
              )}
            </div>
            <div className="text-right">
              {hasAnswerKey ? (
                <>
                  <div className="text-2xl font-bold text-slate-900">{formatMarks(sec.score)}</div>
                  <div className="text-xs text-slate-500">out of {sec.maxMarks} marks</div>
                </>
              ) : (
                <>
                  <div className="text-2xl font-bold text-sky-700">
                    {sec.attempted}/{sec.questions}
                  </div>
                  <div className="text-xs text-slate-500">saved questions</div>
                </>
              )}
            </div>
          </div>
        ))}
      </section>

      {/* Subject-wise & Topic-wise Analytics */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Subject &amp; Topic Analytics</h2>
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setBreakdownTab('subject')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                breakdownTab === 'subject'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Subject-wise ({summary.subjectBreakdown.length})
            </button>
            <button
              type="button"
              onClick={() => setBreakdownTab('topic')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                breakdownTab === 'topic'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Topic-wise ({summary.topicBreakdown.length})
            </button>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <BreakdownTable
              title={breakdownTab === 'subject' ? 'Subject Breakdown' : 'Topic Breakdown'}
              labelHeader={breakdownTab === 'subject' ? 'Subject' : 'Subject :: Topic'}
              rows={activeRows}
              hasAnswerKey={hasAnswerKey}
            />
          </div>
          <div className="lg:col-span-2">
            <BreakdownBarChart
              title={
                hasAnswerKey
                  ? breakdownTab === 'subject'
                    ? 'Subject Accuracy & Negative Loss'
                    : 'Topic Accuracy & Negative Loss'
                  : 'Saved Coverage'
              }
              rows={activeRows}
              hasAnswerKey={hasAnswerKey}
            />
          </div>
        </div>
      </section>

      {/* Review Mode */}
      <section className="space-y-4">
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {hasAnswerKey ? 'Question Review Mode' : 'Saved Responses Review'}
            </h2>
            <p className="text-xs text-slate-500">
              {hasAnswerKey
                ? 'Inspect incorrect, skipped, and marked questions with official answers.'
                : 'Browse your saved responses and bookmarked questions.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(hasAnswerKey
              ? ([
                  ['issues', 'Wrong / Skipped / Marked'],
                  ['wrong', 'Wrong'],
                  ['skipped', 'Skipped'],
                  ['marked', 'Marked'],
                  ['all', 'All Questions'],
                ] as [ReviewStatusFilter, string][])
              : ([
                  ['all', 'All Questions'],
                  ['saved', 'Saved'],
                  ['skipped', 'Skipped'],
                  ['marked', 'Marked'],
                ] as [ReviewStatusFilter, string][])
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setReviewFilter(key)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  reviewFilter === key
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}

            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
              <Filter className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none"
                aria-label="Filter review questions by subject"
              >
                <option value="ALL">All Subjects</option>
                {allSubjects.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {!paper ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Question data file for {attempt.paperId} could not be loaded for full review.
          </div>
        ) : filteredReviewQuestions.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            No questions match this filter combination.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredReviewQuestions.map((q) => {
              const resp = attempt.responses[q.id];
              const isChecked = Boolean(resp?.checked);
              const isCorrect = Boolean(resp?.isCorrect);
              const isMarked = Boolean(resp?.markedForReview);
              const showImg = Boolean(q.hasVisual) || !q.text?.trim() || Boolean(showImageMap[q.id]);
              const isBookmarked = bookmarkedIds.has(q.id);
              const qHasKey = hasAnswerKey && Boolean(q.answer);

              return (
                <article
                  key={q.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
                        Q.{q.number}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        {q.section} · {q.type} · {q.marks}M
                      </span>
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                        {q.subject} — {q.topic}
                      </span>
                      {qHasKey && q.answer?.isMTA && (
                        <span className="rounded-md bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">
                          MTA (+{q.marks})
                        </span>
                      )}
                      {isMarked && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-800">
                          <Flag className="h-3 w-3" />
                          Marked
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {!qHasKey ? (
                        isChecked ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                            <Save className="h-3.5 w-3.5" />
                            Saved
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                            <HelpCircle className="h-3.5 w-3.5" />
                            Skipped
                          </span>
                        )
                      ) : isChecked ? (
                        isCorrect ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Correct (+{formatMarks(resp.awardedMarks)})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800">
                            <XCircle className="h-3.5 w-3.5" />
                            Wrong ({formatMarks(resp.awardedMarks)})
                          </span>
                        )
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                          <HelpCircle className="h-3.5 w-3.5" />
                          Skipped
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => handleToggleBookmark(q)}
                        className={`rounded-lg border p-1.5 ${
                          isBookmarked
                            ? 'border-amber-300 bg-amber-50 text-amber-600'
                            : 'border-slate-200 text-slate-400 hover:text-slate-600'
                        }`}
                        title="Toggle bookmark"
                      >
                        <Bookmark
                          className={`h-4 w-4 ${isBookmarked ? 'fill-amber-400' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    {q.text && <MathText text={q.text} className="text-sm" />}

                    {!q.hasVisual && q.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setShowImageMap((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                        }
                        className="text-xs font-medium text-indigo-600 hover:underline"
                      >
                        {showImg ? 'Hide Original PDF Image' : 'Show Original PDF Image'}
                      </button>
                    )}

                    {showImg && q.imageUrl && (
                      <img
                        src={resolveDataUrl(q.imageUrl)}
                        alt={`Q.${q.number} PDF crop`}
                        className="max-h-96 rounded-lg border border-slate-200 bg-white p-1.5"
                      />
                    )}

                    {q.options.length > 0 && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {q.options.map((opt) => (
                          <div
                            key={opt.label}
                            className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                          >
                            <span className="font-bold text-slate-700">({opt.label})</span>
                            <div className="min-w-0 flex-1 space-y-1">
                              {opt.text && <MathText text={opt.text} className="text-xs" />}
                              {opt.imageUrl && (
                                <img
                                  src={resolveDataUrl(opt.imageUrl)}
                                  alt={`Option ${opt.label}`}
                                  className="max-h-24 rounded border border-slate-200 bg-white p-0.5"
                                />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-6 rounded-xl bg-slate-50 px-4 py-2.5 text-xs">
                      <div>
                        <span className="text-slate-500">Your Answer: </span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatUserAnswer(q)}
                        </span>
                      </div>
                      {qHasKey && (
                        <div>
                          <span className="text-slate-500">Correct Answer: </span>
                          <span className="font-mono font-bold text-emerald-700">
                            {formatAnswerKeyDisplay(q.answer, q.type)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
