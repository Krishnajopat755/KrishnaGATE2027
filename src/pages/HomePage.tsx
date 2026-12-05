import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  KeyRound,
  Layers,
  Play,
  RotateCcw,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type { ActiveTestSession, AttemptRecord, PaperIndexEntry } from '../types/gate';
import { fetchPapersManifest } from '../utils/papers';
import {
  clearActiveSession,
  getPaperAttemptStats,
  loadActiveSession,
  loadAttempts,
} from '../utils/storage';
import { formatMarks } from '../utils/scoring';
import {
  formatDurationHms,
  isLocalEditorAvailable,
} from '../utils/assets';

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const [papers, setPapers] = useState<PaperIndexEntry[]>([]);
  const [selectedPaperCode, setSelectedPaperCode] = useState<string>('');
  const [keyFilter, setKeyFilter] = useState<'all' | 'keyed' | 'unkeyed'>('all');
  const [attempts, setAttempts] = useState<AttemptRecord[]>([]);
  const [activeSession, setActiveSession] = useState<ActiveTestSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAttempts(loadAttempts());
    setActiveSession(loadActiveSession());
    fetchPapersManifest()
      .then((list) => {
        setPapers(list);
        if (list.length > 0) {
          const defaultCode =
            list.find((p) => p.paper === 'DA')?.paper ?? list[0].paper;
          setSelectedPaperCode(defaultCode);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load papers manifest');
      })
      .finally(() => setLoading(false));
  }, []);

  const paperGroups = Array.from(
    papers.reduce((map, entry) => {
      if (!map.has(entry.paper)) {
        map.set(entry.paper, {
          paper: entry.paper,
          paperName: entry.paperName,
          years: [] as PaperIndexEntry[],
        });
      }
      map.get(entry.paper)!.years.push(entry);
      return map;
    }, new Map<string, { paper: string; paperName: string; years: PaperIndexEntry[] }>()),
  )
    .sort(([a], [b]) => (a === 'DA' ? -1 : b === 'DA' ? 1 : a.localeCompare(b)))
    .map(([, group]) => ({
      ...group,
      years: [...group.years].sort(
        (a, b) =>
          b.year - a.year ||
          (a.setLabel ?? '').localeCompare(b.setLabel ?? '', undefined, { numeric: true }),
      ),
    }));

  const currentGroup =
    paperGroups.find((g) => g.paper === selectedPaperCode) ?? paperGroups[0];

  const hasBothKeyTypes = Boolean(
    currentGroup &&
      currentGroup.years.some((e) => e.hasAnswerKey !== false) &&
      currentGroup.years.some((e) => e.hasAnswerKey === false),
  );

  const displayedCards = (currentGroup?.years ?? []).filter((entry) => {
    const keyed = entry.hasAnswerKey !== false;
    if (keyFilter === 'keyed') return keyed;
    if (keyFilter === 'unkeyed') return !keyed;
    return true;
  });

  const handleStartTest = (paperId: string, fresh = false) => {
    if (fresh) {
      clearActiveSession();
      setActiveSession(null);
      navigate(`/test/${paperId}?fresh=1`);
      return;
    }
    navigate(`/test/${paperId}`);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-7 text-white shadow-lg sm:p-9">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-indigo-200">
            <Sparkles className="h-3.5 w-3.5" />
            Offline-ready · Zero Backend · Instant Feedback &amp; Practice Mode
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">
            Practice Official GATE Question Papers in Exam Conditions
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-300 sm:text-base">
            3-hour mock exam interface with instant answer verification for keyed papers, distraction-free save-and-continue mode for unkeyed papers, cropped PDF visuals, and portable JSON backups.
          </p>
        </div>
      </section>

      {/* Active Session Resume Banner */}
      {activeSession && (
        <div className="mt-6 flex flex-col justify-between gap-4 rounded-2xl border border-indigo-200 bg-indigo-50/80 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-indigo-950">
                Unfinished Test in Progress: GATE {activeSession.paper} {activeSession.year}
              </div>
              <div className="text-xs text-indigo-700">
                Time remaining:{' '}
                <span className="font-mono font-semibold">
                  {formatDurationHms(activeSession.remainingSeconds)}
                </span>{' '}
                · {Object.values(activeSession.responses).filter((r) => r.checked).length} saved questions
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                clearActiveSession();
                setActiveSession(null);
              }}
              className="rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => navigate(`/test/${activeSession.paperId}`)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Resume Test
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Paper Selector & Year Cards */}
      <section className="mt-8">
        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            Loading available papers...
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
            <div className="font-semibold">Could not load papers catalog</div>
            <p className="mt-1">{error}</p>
          </div>
        ) : paperGroups.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            No ingested papers found in <code>/public/data/papers.json</code>.
          </div>
        ) : (
          <>
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Select Subject Stream &amp; Year</h2>
                <p className="text-sm text-slate-500">
                  {papers.length} papers loaded across {paperGroups.length} stream(s).
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {paperGroups.map((group) => {
                  const selected = currentGroup?.paper === group.paper;
                  return (
                    <button
                      key={group.paper}
                      type="button"
                      onClick={() => {
                        setSelectedPaperCode(group.paper);
                        setKeyFilter('all');
                      }}
                      className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-all ${
                        selected
                          ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Layers className="h-4 w-4" />
                      <span>GATE {group.paper}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                          selected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {group.years.length}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {currentGroup && (
              <div className="mt-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
                    <BookOpen className="h-4 w-4 text-indigo-600" />
                    <span>
                      GATE {currentGroup.paper} — {currentGroup.paperName}
                    </span>
                  </div>

                  {hasBothKeyTypes && (
                    <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
                      {(
                        [
                          ['all', `All (${currentGroup.years.length})`],
                          [
                            'keyed',
                            `With Key (${currentGroup.years.filter((p) => p.hasAnswerKey !== false).length})`,
                          ],
                          [
                            'unkeyed',
                            `Save-Only / No Key (${currentGroup.years.filter((p) => p.hasAnswerKey === false).length})`,
                          ],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setKeyFilter(k)}
                          className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                            keyFilter === k
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {displayedCards.map((entry) => {
                    const stats = getPaperAttemptStats(entry.id, attempts);
                    const hasResume = activeSession?.paperId === entry.id;
                    const hasKey = entry.hasAnswerKey !== false;

                    return (
                      <article
                        key={entry.id}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center rounded-md bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                                  GATE {entry.paper}
                                </span>
                                {entry.setLabel && (
                                  <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                                    {entry.setLabel}
                                  </span>
                                )}
                                {!hasKey && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700">
                                    <KeyRound className="h-3 w-3" />
                                    No Key
                                  </span>
                                )}
                              </div>
                              <h3 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                                {entry.year} {entry.setLabel ? `· ${entry.setLabel}` : 'Paper'}
                              </h3>
                            </div>
                            <span className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600">
                              {entry.sections.join(' + ')}
                            </span>
                          </div>

                          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
                            <div className="rounded-xl bg-slate-50 p-3">
                              <dt className="flex items-center gap-1.5 text-xs text-slate-500">
                                <FileText className="h-3.5 w-3.5" />
                                Questions
                              </dt>
                              <dd className="mt-1 text-lg font-bold text-slate-900">
                                {entry.questionCount}
                              </dd>
                            </div>
                            <div className="rounded-xl bg-slate-50 p-3">
                              <dt className="flex items-center gap-1.5 text-xs text-slate-500">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Total Marks
                              </dt>
                              <dd className="mt-1 text-lg font-bold text-slate-900">
                                {entry.totalMarks}
                              </dd>
                            </div>
                            <div className="rounded-xl bg-slate-50 p-3">
                              <dt className="text-xs text-slate-500">Attempts</dt>
                              <dd className="mt-1 text-lg font-bold text-slate-900">
                                {stats.count}
                              </dd>
                            </div>
                            <div className="rounded-xl bg-slate-50 p-3">
                              <dt className="flex items-center gap-1 text-xs text-slate-500">
                                <Award className="h-3.5 w-3.5 text-amber-500" />
                                {hasKey ? 'Best Score' : 'Mode'}
                              </dt>
                              <dd className="mt-1 text-base font-bold text-slate-900">
                                {!hasKey
                                  ? 'Save-Only'
                                  : stats.bestScore !== null
                                    ? `${formatMarks(stats.bestScore)}/${entry.totalMarks}`
                                    : '—'}
                              </dd>
                            </div>
                          </dl>

                          {entry.lowConfidenceCount > 0 && isLocalEditorAvailable() && (
                            <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                              <span>
                                {entry.lowConfidenceCount} low-confidence parsed Qs
                              </span>
                              <Link
                                to={`/fix-data?paper=${entry.id}&lowOnly=1`}
                                className="inline-flex items-center gap-1 font-semibold underline hover:text-amber-950"
                              >
                                <Wrench className="h-3 w-3" />
                                Review
                              </Link>
                            </div>
                          )}
                        </div>

                        <div className="mt-6 flex flex-wrap gap-2">
                          {hasResume ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleStartTest(entry.id, false)}
                                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                              >
                                <Play className="h-4 w-4" />
                                Resume
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartTest(entry.id, true)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                                title="Discard saved progress and restart"
                              >
                                <RotateCcw className="h-4 w-4" />
                                Restart
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartTest(entry.id, true)}
                              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700"
                            >
                              <Play className="h-4 w-4" />
                              {stats.count > 0 ? 'Retake Test' : 'Start 3-Hour Test'}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
