import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Flag,
  Image as ImageIcon,
  KeyRound,
  Lock,
  LogOut,
  Save,
  XCircle,
} from 'lucide-react';
import { EXAM_DURATION_SECONDS, SCORING_RULES } from '../config/scoring';
import type {
  ActiveTestSession,
  AttemptRecord,
  PaperData,
  Question,
  QuestionResponse,
} from '../types/gate';
import { fetchPaperData } from '../utils/papers';
import {
  computeAttemptResult,
  createEmptyResponse,
  evaluateQuestionResponse,
  formatAnswerKeyDisplay,
  formatMarks,
  getMcqNegativePenalty,
  normalizeOptionList,
} from '../utils/scoring';
import {
  clearActiveSession,
  isQuestionBookmarked,
  loadActiveSession,
  loadBookmarks,
  saveActiveSession,
  saveAttempt,
  toggleBookmark,
} from '../utils/storage';
import {
  formatDurationHms,
  formatPaperHeading,
  resolveDataUrl,
} from '../utils/assets';
import { MathText } from '../components/MathText';
import { QuestionPalette } from '../components/QuestionPalette';
import { ConfirmEndModal } from '../components/ConfirmEndModal';

function buildInitialSession(paper: PaperData): ActiveTestSession {
  const responses: Record<string, QuestionResponse> = {};
  for (const q of paper.questions) {
    responses[q.id] = createEmptyResponse(q.id);
  }
  if (paper.questions[0]) {
    responses[paper.questions[0].id].visited = true;
  }
  return {
    paperId: paper.id,
    paper: paper.paper,
    paperName: paper.paperName,
    year: paper.year,
    hasAnswerKey: paper.hasAnswerKey !== false,
    startedAt: new Date().toISOString(),
    remainingSeconds: EXAM_DURATION_SECONDS,
    currentQuestionIndex: 0,
    responses,
  };
}

export const TestPage: React.FC = () => {
  const { paperId = '' } = useParams<{ paperId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const [paper, setPaper] = useState<PaperData | null>(null);
  const [session, setSession] = useState<ActiveTestSession | null>(null);
  const [activeSection, setActiveSection] = useState<string>('');
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [showEndModal, setShowEndModal] = useState(false);
  const [showPdfFallbackMap, setShowPdfFallbackMap] = useState<Record<string, boolean>>({});
  const [natError, setNatError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const submittedRef = useRef(false);

  useEffect(() => {
    setBookmarkedIds(new Set(loadBookmarks().map((b) => b.questionId)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    submittedRef.current = false;

    const freshRequested = searchParams.get('fresh') === '1';

    fetchPaperData(paperId)
      .then((loaded) => {
        if (cancelled) return;
        setPaper(loaded);

        const existing = loadActiveSession();
        let nextSession: ActiveTestSession;
        if (!freshRequested && existing && existing.paperId === loaded.id) {
          const mergedResponses: Record<string, QuestionResponse> = {};
          for (const q of loaded.questions) {
            mergedResponses[q.id] = existing.responses[q.id] ?? createEmptyResponse(q.id);
          }
          const idx = Math.min(
            Math.max(0, existing.currentQuestionIndex),
            Math.max(0, loaded.questions.length - 1),
          );
          if (loaded.questions[idx]) {
            mergedResponses[loaded.questions[idx].id] = {
              ...mergedResponses[loaded.questions[idx].id],
              visited: true,
            };
          }
          nextSession = {
            ...existing,
            currentQuestionIndex: idx,
            responses: mergedResponses,
          };
        } else {
          nextSession = buildInitialSession(loaded);
          if (freshRequested) {
            setSearchParams({}, { replace: true });
          }
        }

        setSession(nextSession);
        saveActiveSession(nextSession);
        const currentQ = loaded.questions[nextSession.currentQuestionIndex];
        setActiveSection(currentQ?.section ?? loaded.sections[0] ?? '');
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load paper');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [paperId]);

  const finishAttempt = useCallback(
    (autoSubmitted: boolean) => {
      if (!paper || !session || submittedRef.current) return;
      submittedRef.current = true;

      const timeTakenSeconds = Math.max(
        0,
        EXAM_DURATION_SECONDS - session.remainingSeconds,
      );
      const summary = computeAttemptResult(paper, session.responses);
      const attemptId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const record: AttemptRecord = {
        id: attemptId,
        paperId: paper.id,
        paper: paper.paper,
        paperName: paper.paperName,
        year: paper.year,
        setLabel: paper.setLabel,
        hasAnswerKey: paper.hasAnswerKey !== false,
        startedAt: session.startedAt,
        completedAt: new Date().toISOString(),
        timeTakenSeconds,
        autoSubmitted,
        summary,
        responses: session.responses,
      };

      saveAttempt(record);
      clearActiveSession();
      navigate(`/results/${attemptId}`, { replace: true });
    },
    [paper, session, navigate],
  );

  useEffect(() => {
    if (session && !submittedRef.current) {
      saveActiveSession(session);
    }
  }, [session]);

  useEffect(() => {
    if (!paper || !session || submittedRef.current) return;

    const timerId = window.setInterval(() => {
      setSession((prev) => {
        if (!prev || submittedRef.current) return prev;
        if (prev.remainingSeconds <= 1) {
          return { ...prev, remainingSeconds: 0 };
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [Boolean(paper), Boolean(session)]);

  useEffect(() => {
    if (session && session.remainingSeconds === 0 && !submittedRef.current) {
      finishAttempt(true);
    }
  }, [session?.remainingSeconds, finishAttempt]);

  const currentQuestion: Question | null =
    paper && session ? paper.questions[session.currentQuestionIndex] ?? null : null;

  const currentResponse: QuestionResponse | null =
    session && currentQuestion
      ? session.responses[currentQuestion.id] ?? createEmptyResponse(currentQuestion.id)
      : null;

  const paperHasKey = Boolean(paper && paper.hasAnswerKey !== false);
  const questionHasKey = Boolean(paperHasKey && currentQuestion?.answer);

  const stats = useMemo(() => {
    if (!paper || !session) {
      return { answered: 0, unanswered: 0, marked: 0 };
    }
    let answered = 0;
    let marked = 0;
    for (const q of paper.questions) {
      const r = session.responses[q.id];
      if (r?.checked) answered += 1;
      if (r?.markedForReview) marked += 1;
    }
    return {
      answered,
      unanswered: paper.questions.length - answered,
      marked,
    };
  }, [paper, session]);

  const jumpToQuestion = (index: number) => {
    if (!paper || !session) return;
    const bounded = Math.min(Math.max(0, index), paper.questions.length - 1);
    const targetQ = paper.questions[bounded];
    if (!targetQ) return;

    setNatError(null);
    setSavedNotice(null);
    setActiveSection(targetQ.section);
    setSession((prev) => {
      if (!prev) return prev;
      const prevResp = prev.responses[targetQ.id] ?? createEmptyResponse(targetQ.id);
      return {
        ...prev,
        currentQuestionIndex: bounded,
        responses: {
          ...prev.responses,
          [targetQ.id]: { ...prevResp, visited: true },
        },
      };
    });
  };

  const handleSectionSelect = (sec: string) => {
    setActiveSection(sec);
    if (!paper || !session) return;
    const curr = paper.questions[session.currentQuestionIndex];
    if (curr?.section !== sec) {
      const firstIdx = paper.questions.findIndex((q) => q.section === sec);
      if (firstIdx !== -1) {
        jumpToQuestion(firstIdx);
      }
    }
  };

  const handleMcqClick = (optionLabel: string) => {
    if (!currentQuestion || !currentResponse) return;

    // Unkeyed mode: simply save choice without showing right/wrong or locking
    if (!questionHasKey) {
      setSavedNotice('Response saved');
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          responses: {
            ...prev.responses,
            [currentQuestion.id]: {
              ...currentResponse,
              visited: true,
              checked: true,
              selectedOptions: [optionLabel],
              isCorrect: null,
              awardedMarks: 0,
            },
          },
        };
      });
      return;
    }

    if (currentResponse.checked) return;

    const draftResponse: QuestionResponse = {
      ...currentResponse,
      visited: true,
      checked: true,
      selectedOptions: [optionLabel],
    };
    const evalResult = evaluateQuestionResponse(currentQuestion, draftResponse, true);

    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...draftResponse,
            isCorrect: evalResult.isCorrect,
            awardedMarks: evalResult.awardedMarks,
          },
        },
      };
    });
  };

  const handleMsqToggle = (optionLabel: string) => {
    if (!currentQuestion || !currentResponse) return;
    if (questionHasKey && currentResponse.checked) return;

    const currentSet = new Set(currentResponse.selectedOptions);
    if (currentSet.has(optionLabel)) {
      currentSet.delete(optionLabel);
    } else {
      currentSet.add(optionLabel);
    }
    const nextSelected = normalizeOptionList(Array.from(currentSet));

    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...currentResponse,
            visited: true,
            checked: !questionHasKey ? nextSelected.length > 0 : false,
            selectedOptions: nextSelected,
            isCorrect: null,
            awardedMarks: 0,
          },
        },
      };
    });
  };

  const handleMsqCheck = () => {
    if (!currentQuestion || !currentResponse) return;

    if (!questionHasKey) {
      handleSaveAndContinue();
      return;
    }

    if (currentResponse.checked || currentResponse.selectedOptions.length === 0) return;

    const draftResponse: QuestionResponse = {
      ...currentResponse,
      visited: true,
      checked: true,
    };
    const evalResult = evaluateQuestionResponse(currentQuestion, draftResponse, true);

    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...draftResponse,
            isCorrect: evalResult.isCorrect,
            awardedMarks: evalResult.awardedMarks,
          },
        },
      };
    });
  };

  const handleNatInputChange = (val: string) => {
    if (!currentQuestion || !currentResponse) return;
    if (questionHasKey && currentResponse.checked) return;

    setNatError(null);
    setSavedNotice(null);
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...currentResponse,
            visited: true,
            checked: !questionHasKey ? val.trim().length > 0 : false,
            natValue: val,
            isCorrect: null,
            awardedMarks: 0,
          },
        },
      };
    });
  };

  const handleNatCheck = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentQuestion || !currentResponse) return;

    if (!questionHasKey) {
      handleSaveAndContinue();
      return;
    }

    if (currentResponse.checked) return;

    const trimmed = currentResponse.natValue.trim();
    if (!trimmed) {
      setNatError('Please enter a numeric answer before checking.');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setNatError('Please enter a valid finite number (for example: 42 or -1.25).');
      return;
    }

    const draftResponse: QuestionResponse = {
      ...currentResponse,
      visited: true,
      checked: true,
      natValue: trimmed,
    };
    const evalResult = evaluateQuestionResponse(currentQuestion, draftResponse, true);

    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...draftResponse,
            isCorrect: evalResult.isCorrect,
            awardedMarks: evalResult.awardedMarks,
          },
        },
      };
    });
  };

  const handleSaveAndContinue = () => {
    if (!paper || !session || !currentQuestion || !currentResponse) return;

    const hasContent =
      currentQuestion.type === 'NAT'
        ? currentResponse.natValue.trim().length > 0
        : currentResponse.selectedOptions.length > 0;

    const nextResp: QuestionResponse = {
      ...currentResponse,
      visited: true,
      checked: hasContent,
      natValue:
        currentQuestion.type === 'NAT'
          ? currentResponse.natValue.trim()
          : currentResponse.natValue,
      isCorrect: null,
      awardedMarks: 0,
    };

    const nextIdx =
      session.currentQuestionIndex < paper.questions.length - 1
        ? session.currentQuestionIndex + 1
        : session.currentQuestionIndex;
    const nextQ = paper.questions[nextIdx];

    setNatError(null);
    setActiveSection(nextQ?.section ?? activeSection);
    setSession((prev) => {
      if (!prev) return prev;
      const nextMap: Record<string, QuestionResponse> = {
        ...prev.responses,
        [currentQuestion.id]: nextResp,
      };
      if (nextQ && nextIdx !== session.currentQuestionIndex) {
        const targetPrev = nextMap[nextQ.id] ?? createEmptyResponse(nextQ.id);
        nextMap[nextQ.id] = { ...targetPrev, visited: true };
      }
      return {
        ...prev,
        currentQuestionIndex: nextIdx,
        responses: nextMap,
      };
    });
    if (nextIdx === session.currentQuestionIndex) {
      setSavedNotice(hasContent ? 'Saved response.' : 'No answer selected.');
    } else {
      setSavedNotice(null);
    }
  };

  const handleClearResponse = () => {
    if (!currentQuestion || !currentResponse || questionHasKey) return;
    setSavedNotice(null);
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...currentResponse,
            visited: true,
            checked: false,
            selectedOptions: [],
            natValue: '',
            isCorrect: null,
            awardedMarks: 0,
          },
        },
      };
    });
  };

  const handleToggleMarkReview = () => {
    if (!currentQuestion || !currentResponse) return;
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        responses: {
          ...prev.responses,
          [currentQuestion.id]: {
            ...currentResponse,
            visited: true,
            markedForReview: !currentResponse.markedForReview,
          },
        },
      };
    });
  };

  const handleToggleBookmark = () => {
    if (!paper || !currentQuestion) return;
    const { bookmarks } = toggleBookmark(currentQuestion, {
      id: paper.id,
      paper: paper.paper,
      year: paper.year,
    });
    setBookmarkedIds(new Set(bookmarks.map((b) => b.questionId)));
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 text-center text-sm text-slate-500">
        Loading GATE test interface...
      </div>
    );
  }

  if (error || !paper || !session || !currentQuestion || !currentResponse) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-900">
          <h2 className="text-lg font-bold">Unable to load exam paper</h2>
          <p className="mt-1 text-sm">{error ?? 'Paper data unavailable.'}</p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-4 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"
          >
            Back to Papers
          </button>
        </div>
      </div>
    );
  }

  const isLowTime = session.remainingSeconds <= 600;
  const isCriticalTime = session.remainingSeconds <= 120;
  const isBookmarked =
    bookmarkedIds.has(currentQuestion.id) || isQuestionBookmarked(currentQuestion.id);

  const showImageAlways = Boolean(currentQuestion.hasVisual) || !currentQuestion.text?.trim();
  const showFallbackImage =
    showImageAlways || Boolean(showPdfFallbackMap[currentQuestion.id]);

  const correctOptionsSet = new Set<string>(
    questionHasKey && currentQuestion.answer
      ? currentQuestion.type === 'MCQ'
        ? normalizeOptionList(currentQuestion.answer.mcq ?? [])
        : currentQuestion.type === 'MSQ'
          ? normalizeOptionList((currentQuestion.answer.msq ?? [])[0] ?? [])
          : []
      : [],
  );

  const msqMatchedSet = (() => {
    if (!questionHasKey || !currentQuestion.answer || currentQuestion.type !== 'MSQ' || !currentResponse.checked) {
      return correctOptionsSet;
    }
    const validSets = currentQuestion.answer.msq ?? [];
    const picked = new Set(normalizeOptionList(currentResponse.selectedOptions));
    const exactMatch = validSets.find((set) => {
      const norm = normalizeOptionList(set);
      return norm.length === picked.size && norm.every((o) => picked.has(o));
    });
    if (exactMatch) return new Set(normalizeOptionList(exactMatch));
    return new Set(normalizeOptionList(validSets[0] ?? []));
  })();

  const negativeInfo = !questionHasKey
    ? 'No Answer Key — Save & Continue'
    : currentQuestion.answer?.isMTA
      ? 'MTA (Full marks to all)'
      : currentQuestion.type === 'MCQ'
        ? `-${formatMarks(getMcqNegativePenalty(currentQuestion.marks))} for wrong`
        : currentQuestion.type === 'MSQ' && SCORING_RULES.MSQ_NEGATIVE_PENALTY === 0
          ? 'No negative marks'
          : 'No negative marks';

  const isLocked = questionHasKey && currentResponse.checked;

  return (
    <div className="min-h-[calc(100vh-65px)] bg-slate-50 pb-10">
      {/* Persistent Exam Top Bar */}
      <div className="sticky top-[61px] z-20 border-b border-slate-200 bg-white shadow-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                <span>{formatPaperHeading(paper.paper, paper.year, paper.setLabel)}</span>
                {!paperHasKey && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                    <KeyRound className="h-3 w-3" />
                    No Key Mode
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500">
                Question {session.currentQuestionIndex + 1} of {paper.questions.length} ·{' '}
                {stats.answered} {paperHasKey ? 'answered' : 'saved'} · {stats.marked} marked
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 font-mono text-sm font-bold transition-colors ${
                isCriticalTime
                  ? 'animate-pulse border-rose-300 bg-rose-50 text-rose-700'
                  : isLowTime
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-slate-100 text-slate-800'
              }`}
              aria-label="Remaining exam time"
            >
              <Clock className="h-4 w-4" />
              <span>{formatDurationHms(session.remainingSeconds)}</span>
            </div>

            <button
              type="button"
              onClick={() => setShowEndModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-rose-700"
            >
              <LogOut className="h-4 w-4" />
              <span>End Test</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-column exam layout */}
      <div className="mx-auto mt-5 grid max-w-7xl gap-6 px-4 sm:px-6 lg:grid-cols-[1fr_320px]">
        {/* Question Card */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
          {/* Question Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-bold text-white">
                Q.{currentQuestion.number}
              </span>
              <span className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                Section: {currentQuestion.section}
              </span>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                {currentQuestion.type}
              </span>
              <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                +{currentQuestion.marks} {currentQuestion.marks === 1 ? 'Mark' : 'Marks'}
              </span>
              <span className="text-xs text-slate-500">({negativeInfo})</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleMarkReview}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  currentResponse.markedForReview
                    ? 'border-purple-600 bg-purple-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Flag className="h-3.5 w-3.5" />
                {currentResponse.markedForReview ? 'Marked for Review' : 'Mark for Review'}
              </button>

              <button
                type="button"
                onClick={handleToggleBookmark}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  isBookmarked
                    ? 'border-amber-400 bg-amber-50 text-amber-700'
                    : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                aria-label="Bookmark question"
                title="Bookmark question across attempts"
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-amber-400 text-amber-500' : ''}`}
                />
                <span>{isBookmarked ? 'Bookmarked' : 'Bookmark'}</span>
              </button>
            </div>
          </div>

          {/* Unkeyed notice or MTA notice */}
          {!questionHasKey && (
            <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
              <KeyRound className="h-4 w-4 shrink-0 text-sky-600" />
              <span>
                This paper does not have an official answer key. Select or enter your answer and click{' '}
                <strong>Save &amp; Continue</strong> — no right/wrong verdict will be shown.
              </span>
            </div>
          )}

          {questionHasKey && currentQuestion.answer?.isMTA && (
            <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
              <AlertCircle className="h-4 w-4 shrink-0 text-sky-600" />
              <span>
                <strong>Marks to All (MTA):</strong> Official answer key awards full{' '}
                {currentQuestion.marks} mark(s) to every candidate on this question.
              </span>
            </div>
          )}

          {/* Question Body */}
          <div className="flex-1 space-y-5 p-5 sm:p-6">
            {currentQuestion.text && (
              <MathText text={currentQuestion.text} className="text-[15px] leading-7" />
            )}

            <div className="space-y-2">
              {!showImageAlways && currentQuestion.imageUrl && (
                <button
                  type="button"
                  onClick={() =>
                    setShowPdfFallbackMap((prev) => ({
                      ...prev,
                      [currentQuestion.id]: !prev[currentQuestion.id],
                    }))
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  {showFallbackImage ? 'Hide Original PDF Image' : 'View Original PDF Image'}
                </button>
              )}

              {showFallbackImage && currentQuestion.imageUrl && (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-2">
                  <div className="mb-1 flex items-center justify-between px-1 text-[11px] font-medium text-slate-400">
                    <span>Original PDF Crop (Q.{currentQuestion.number})</span>
                    {currentQuestion.hasVisual && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">
                        Figure / Table / Equation View
                      </span>
                    )}
                  </div>
                  <img
                    src={resolveDataUrl(currentQuestion.imageUrl)}
                    alt={`GATE ${paper.paper} ${paper.year} Question ${currentQuestion.number}`}
                    className="max-h-[560px] w-auto max-w-full rounded-lg object-contain"
                  />
                </div>
              )}
            </div>

            {/* Answer Controls */}
            {currentQuestion.type === 'MCQ' && (
              <div className="space-y-2.5 pt-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {questionHasKey
                    ? 'Single Choice (MCQ) — Click an option to check immediately'
                    : 'Single Choice (MCQ) — Select an option and Save & Continue'}
                </div>
                {currentQuestion.options.map((opt) => {
                  const isSelected = currentResponse.selectedOptions.includes(opt.label);
                  const isCorrectOpt = correctOptionsSet.has(opt.label);

                  let cardClass = isSelected
                    ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40';

                  if (isLocked) {
                    if (isCorrectOpt) {
                      cardClass =
                        'border-emerald-500 bg-emerald-50/90 ring-1 ring-emerald-500';
                    } else if (isSelected && !isCorrectOpt) {
                      cardClass =
                        'border-rose-500 bg-rose-50/90 ring-1 ring-rose-500';
                    } else {
                      cardClass = 'border-slate-200 bg-slate-50/60 opacity-80';
                    }
                  }

                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleMcqClick(opt.label)}
                      className={`flex w-full items-start gap-3.5 rounded-xl border p-3.5 text-left transition-all disabled:cursor-default ${cardClass}`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                          isLocked && isCorrectOpt
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : isLocked && isSelected && !isCorrectOpt
                              ? 'border-rose-600 bg-rose-600 text-white'
                              : isSelected
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-300 bg-slate-50 text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </span>
                      <div className="min-w-0 flex-1 space-y-2">
                        {opt.text && <MathText text={opt.text} className="text-[15px]" />}
                        {opt.imageUrl && (
                          <img
                            src={resolveDataUrl(opt.imageUrl)}
                            alt={`Option ${opt.label}`}
                            className="max-h-40 rounded border border-slate-200 bg-white p-1"
                          />
                        )}
                      </div>
                      {isLocked && isCorrectOpt && (
                        <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-emerald-600" />
                      )}
                      {isLocked && isSelected && !isCorrectOpt && (
                        <XCircle className="mt-1 h-5 w-5 shrink-0 text-rose-600" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {currentQuestion.type === 'MSQ' && (
              <div className="space-y-3 pt-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {questionHasKey
                    ? 'Multiple Select (MSQ) — Select all correct options, then click Check Answer'
                    : 'Multiple Select (MSQ) — Select options and click Save & Continue'}
                </div>
                <div className="space-y-2.5">
                  {currentQuestion.options.map((opt) => {
                    const isSelected = currentResponse.selectedOptions.includes(opt.label);
                    const isKeyOpt = msqMatchedSet.has(opt.label);

                    let cardClass = isSelected
                      ? 'border-indigo-500 bg-indigo-50/70'
                      : 'border-slate-200 bg-white hover:border-indigo-300';

                    if (isLocked) {
                      if (isKeyOpt) {
                        cardClass =
                          'border-emerald-500 bg-emerald-50/90 ring-1 ring-emerald-500';
                      } else if (isSelected && !isKeyOpt) {
                        cardClass =
                          'border-rose-500 bg-rose-50/90 ring-1 ring-rose-500';
                      } else {
                        cardClass = 'border-slate-200 bg-slate-50/60 opacity-80';
                      }
                    }

                    return (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={isLocked}
                        onClick={() => handleMsqToggle(opt.label)}
                        className={`flex w-full items-start gap-3.5 rounded-xl border p-3.5 text-left transition-all disabled:cursor-default ${cardClass}`}
                      >
                        <span
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs font-bold ${
                            isSelected
                              ? isLocked && !isKeyOpt
                                ? 'border-rose-600 bg-rose-600 text-white'
                                : isLocked && isKeyOpt
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-indigo-600 bg-indigo-600 text-white'
                              : isLocked && isKeyOpt
                                ? 'border-emerald-600 bg-emerald-100 text-emerald-800'
                                : 'border-slate-300 bg-white text-slate-700'
                          }`}
                        >
                          {opt.label}
                        </span>
                        <div className="min-w-0 flex-1 space-y-2">
                          {opt.text && <MathText text={opt.text} className="text-[15px]" />}
                          {opt.imageUrl && (
                            <img
                              src={resolveDataUrl(opt.imageUrl)}
                              alt={`Option ${opt.label}`}
                              className="max-h-40 rounded border border-slate-200 bg-white p-1"
                            />
                          )}
                        </div>
                        {isLocked && isKeyOpt && (
                          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                        )}
                        {isLocked && isSelected && !isKeyOpt && (
                          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {questionHasKey && !currentResponse.checked && (
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={currentResponse.selectedOptions.length === 0}
                      onClick={handleMsqCheck}
                      className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      Check Answer
                    </button>
                  </div>
                )}
              </div>
            )}

            {currentQuestion.type === 'NAT' && (
              <form onSubmit={handleNatCheck} className="space-y-3 pt-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Numerical Answer Type (NAT)
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isLocked}
                    value={currentResponse.natValue}
                    onChange={(e) => handleNatInputChange(e.target.value)}
                    placeholder="Enter numeric value (e.g. 9.0 or -2)"
                    className="w-full max-w-xs rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100 disabled:text-slate-600"
                  />
                  {questionHasKey && !currentResponse.checked && (
                    <button
                      type="submit"
                      className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700"
                    >
                      Check Answer
                    </button>
                  )}
                </div>
                {natError && (
                  <p className="text-xs font-medium text-rose-600">{natError}</p>
                )}
              </form>
            )}

            {/* Unkeyed Save & Continue controls */}
            {!questionHasKey && (
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleSaveAndContinue}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700"
                >
                  <Save className="h-4 w-4" />
                  Save &amp; Continue
                </button>
                <button
                  type="button"
                  onClick={handleClearResponse}
                  disabled={!currentResponse.checked && currentResponse.selectedOptions.length === 0 && !currentResponse.natValue}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  Clear Selection
                </button>
                {savedNotice && (
                  <span className="text-xs font-semibold text-sky-700">{savedNotice}</span>
                )}
              </div>
            )}

            {/* Locked Answer Feedback Banner (keyed papers only) */}
            {isLocked && currentQuestion.answer && (
              <div
                className={`mt-4 flex flex-col gap-1.5 rounded-xl border p-4 text-sm ${
                  currentResponse.isCorrect
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-rose-200 bg-rose-50 text-rose-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    {currentResponse.isCorrect ? (
                      <>
                        <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                        <span>
                          Correct! (+{formatMarks(currentResponse.awardedMarks)} marks)
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-5 w-5 text-rose-600" />
                        <span>
                          Incorrect ({formatMarks(currentResponse.awardedMarks)} marks)
                        </span>
                      </>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                    <Lock className="h-3 w-3" />
                    Locked
                  </span>
                </div>
                <div className="text-xs font-medium">
                  Correct Answer:{' '}
                  <span className="font-mono font-bold">
                    {formatAnswerKeyDisplay(currentQuestion.answer, currentQuestion.type)}
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  Tag: {currentQuestion.subject} · {currentQuestion.topic}
                </div>
              </div>
            )}
          </div>

          {/* Previous / Next Footer */}
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3.5">
            <button
              type="button"
              disabled={session.currentQuestionIndex <= 0}
              onClick={() => jumpToQuestion(session.currentQuestionIndex - 1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </button>

            <div className="hidden text-xs font-medium text-slate-500 sm:block">
              {currentQuestion.subject} · {currentQuestion.topic}
            </div>

            <button
              type="button"
              disabled={session.currentQuestionIndex >= paper.questions.length - 1}
              onClick={() => jumpToQuestion(session.currentQuestionIndex + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </section>

        {/* Question Palette Sidebar */}
        <div className="lg:sticky lg:top-[132px] lg:self-start">
          <QuestionPalette
            questions={paper.questions}
            sections={paper.sections}
            activeSection={activeSection}
            onSelectSection={handleSectionSelect}
            currentIndex={session.currentQuestionIndex}
            onJumpToQuestion={jumpToQuestion}
            responses={session.responses}
            hasAnswerKey={paperHasKey}
          />
        </div>
      </div>

      <ConfirmEndModal
        open={showEndModal}
        answeredCount={stats.answered}
        unansweredCount={stats.unanswered}
        markedCount={stats.marked}
        totalQuestions={paper.questions.length}
        hasAnswerKey={paperHasKey}
        onCancel={() => setShowEndModal(false)}
        onConfirm={() => finishAttempt(false)}
      />
    </div>
  );
};
